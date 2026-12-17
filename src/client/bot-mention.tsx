import type { Context } from '@deepseek-ai/cordis'
import type { CommandClaim, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamRemote } from '../shared/remote.ts'
import { BotAvatar } from './bot-avatar.tsx'

type Target = { id: string; handle: string; sid: string; leader: string }
export function installBots(ctx: Context, remote: TeamRemote) {
  ctx.inject(['inputTriggers'], (scope) => {
    const sessions = scope.sessions as unknown as ISessions
    async function choices(sid: SessionId, query: string, signal?: AbortSignal) {
      if (!sessions.binding(sid) || sessions.subagentAddress(sid)) return []
      const reply = await remote.bots({}, signal)
      if (!reply.ok || signal?.aborted) return []
      const term = query.toLowerCase()
      return reply.value
        .filter((b) => [b.name, b.bio, b.handle].join(' ').toLowerCase().includes(term))
        .sort((a, b) => Number(b.handle === term) - Number(a.handle === term))
        .map((bot) => ({
          name: '@' + bot.handle + ' · ' + bot.name,
          description: bot.reason || bot.bio || '发送需求，或输入编号查询和补充',
          section: '团队主控',
          icon: () => <BotAvatar id={bot.id} avatar={bot.avatar} size={20} />,
          value: JSON.stringify({ id: bot.id, handle: bot.handle, sid, leader: bot.leader }),
        }))
        .slice(0, 16)
    }
    function claim(t: Target): CommandClaim {
      let key = crypto.randomUUID(),
        last = ''
      return {
        name: 'bot:' + t.handle,
        token: '/bot:' + t.handle + ' ',
        hint: '发送给 @' + t.handle + ' · 输入需求，或编号和补充说明',
        attachments: false,
        async submit(args, actx, files) {
          const binding = sessions.binding(t.sid as SessionId)
          if (
            !binding ||
            sessions.sessionOf(actx) !== binding.session ||
            files.length ||
            !args.trim() ||
            args.length > 5000
          )
            return { kind: 'error', text: '请在原会话发送 1–5000 字纯文本。' }
          if (args !== last) {
            key = crypto.randomUUID()
            last = args
          }
          try {
            const r = await remote.desk({
              action: 'address',
              tid: t.id,
              handle: t.handle,
              key,
              text: args,
              sid: t.sid,
            })
            if (r.ok) return { kind: r.value.ok ? 'success' : 'error', text: r.value.note }
          } catch {}
          return { kind: 'error', text: '连接中断，请核对总览或重试。' }
        },
      }
    }
    const source: InputTriggerSource = {
      name: 'sat-bot',
      trigger: '@',
      showGroupTitle: false,
      order: 10,
      candidates: ({ sessionId }, { query, signal }) => choices(sessionId, query, signal),
      onPick({ candidate, session, position }) {
        if (!candidate.value) return 'handled'
        const t: Target = JSON.parse(candidate.value)
        if (session.sessionId !== t.sid) return 'handled'
        if (position === 'leading') return { claim: claim(t) }
        return {
          insert: {
            source: 'sat-bot',
            ref: candidate.value,
            label: '@' + t.handle,
            appearance: 'session',
            clipboardText: '@' + t.handle,
          },
        }
      },
      openReference(_session, { ref }) {
        scope.uiWorkspace.openSession((JSON.parse(ref) as Target).leader as SessionId)
        return true
      },
      codec: {
        clipboardText: (ref) => '@' + JSON.parse(ref).handle,
        async serialize(ref, signal) {
          const t: Target = JSON.parse(ref)
          const r = await remote.bots({}, signal)
          const bot =
            r.ok && r.value.find((b) => b.id === t.id && b.handle === t.handle && b.leader === t.leader)
          if (!bot) throw Error('主控已变更，请重新选择')
          return '【团队主控 @' + bot.handle + ' · ' + bot.name + '】'
        },
      },
    }
    scope.effect(() => scope.inputTriggers.registerSource(source))
    async function match(sid: SessionId, token: string) {
      const handle = /^\/bot:([a-z][a-z0-9_-]{1,31})$/i.exec(token)?.[1]?.toLowerCase()
      if (!handle) return
      const item = (await choices(sid, handle)).find((x) => JSON.parse(x.value).handle === handle)
      if (!item) throw Error('主控不可用，请重新选择')
      return claim(JSON.parse(item.value))
    }
    scope.effect(() =>
      scope.inputTriggers.registerSource({
        name: 'sat-bot-command',
        trigger: '/',
        showGroupTitle: false,
        async candidates() {
          return []
        },
        onPick() {
          return 'handled'
        },
        matchClaim: ({ sessionId }, token) => match(sessionId, token),
        async matchEnter({ sessionId }, line) {
          const cmd = await match(sessionId, line.split(/\s/, 1)[0]!)
          if (cmd) return { claim: cmd }
        },
      }),
    )
  })
}
