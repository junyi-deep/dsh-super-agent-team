import type { Context } from '@deepseek-ai/cordis'
import type { CommandClaim, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamRemote } from '../shared/remote.ts'
import { BotAvatar } from './bot-avatar.tsx'

type Target = { id: string; handle: string; sid: string; leader: string; name: string }

// DSH saves only the command spelling. A handle can be reassigned while a
// draft is closed. Bind its visible chip to the original route, not the title.
// This is a stale-draft check only; the host still authorizes the full tuple.
async function spellingFor(t: Target) {
  const bytes = new TextEncoder().encode(JSON.stringify([t.sid, t.id, t.leader, t.handle]))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const pin = btoa(String.fromCharCode(...new Uint8Array(hash, 0, 9)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
  return '/@' + t.handle + '#' + pin
}

export function installBots(ctx: Context, remote: TeamRemote) {
  ctx.inject(['inputTriggers'], (scope) => {
    const sessions = scope.sessions as unknown as ISessions
    // If an edit races chip restoration DSH can adjudicate the literal
    // spelling on Enter. Keep that legacy handle blocked until a fresh pick.
    const legacyDraft = new WeakMap<object, string>()
    async function choices(sid: SessionId, query: string, signal?: AbortSignal, direct = true) {
      if (!sessions.binding(sid) || sessions.subagentAddress(sid)) return []
      const reply = await remote.bots({}, signal)
      if (!reply.ok || signal?.aborted) return []
      const term = query.toLowerCase()
      const bots = reply.value
        .filter(
          (b) =>
            (!direct || b.leader !== sid) && [b.name, b.bio, b.handle].join(' ').toLowerCase().includes(term),
        )
        .sort((a, b) => Number(b.handle === term) - Number(a.handle === term))
        .slice(0, 16)
      // onPick is synchronous, so prepare the spelling with the candidate.
      return Promise.all(
        bots.map(async (bot) => {
          const t = { id: bot.id, handle: bot.handle, sid, leader: bot.leader, name: bot.name }
          return {
            name: bot.name + ' · @' + bot.handle,
            description: direct ? bot.reason || bot.bio || '发送消息到已有会话' : '仅引用，不发送消息',
            section: direct ? '发消息给主控' : '引用主控',
            icon: () => <BotAvatar id={bot.id} avatar={bot.avatar} size={20} />,
            value: JSON.stringify(direct ? { ...t, spelling: await spellingFor(t) } : t),
          }
        }),
      )
    }
    // A leading selection consumes the submission. DSH persists a command chip
    // only when its spelling begins with "/", even for the native @ menu.
    function claim(t: Target, spelling: string): CommandClaim {
      let key = crypto.randomUUID(),
        last = ''
      return {
        name: 'bot:' + t.handle,
        token: spelling + ' ',
        hint: '发送消息到「' + t.name + '」',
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
              action: 'botMessage',
              leader: t.leader,
              tid: t.id,
              handle: t.handle,
              key,
              text: args,
              sid: t.sid,
            })
            if (r.ok) return { kind: r.value.ok ? 'success' : 'error', text: r.value.note }
          } catch {}
          return { kind: 'error', text: '请核对目标会话，或确认插件核心已更新后重试。' }
        },
      }
    }
    const source: InputTriggerSource = {
      name: 'sat-bot',
      trigger: '@',
      showGroupTitle: false,
      order: 10,
      candidates: ({ sessionId }, { query, signal, position }) =>
        choices(sessionId, query, signal, position === 'leading'),
      onPick({ candidate, session, position }) {
        if (!candidate.value) return 'handled'
        const t: Target & { spelling?: string } = JSON.parse(candidate.value)
        if (session.sessionId !== t.sid) return 'handled'
        if (position === 'leading') {
          const live = sessions.binding(session.sessionId)?.session
          if (!live || !t.spelling) return 'handled'
          legacyDraft.delete(live)
          return { claim: claim(t, t.spelling) }
        }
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
    async function match(sid: SessionId, token: string, signal: AbortSignal, restoring: boolean) {
      const parsed = /^\/(?:bot:|@)([a-z][a-z0-9_-]{1,31})(#.*)?$/i.exec(token)
      const handle = parsed?.[1]?.toLowerCase()
      if (!handle) return
      // Old chips have no provable destination. Claim them without dispatch
      // instead of allowing DSH to retry the unpinned text as a fresh command.
      const live = sessions.binding(sid)?.session
      if (!parsed?.[2] && (restoring || (live && legacyDraft.get(live) === handle))) {
        if (live) legacyDraft.set(live, handle)
        const hint = '旧草稿无法核实收件人，请删除命令并通过 @ 重新选择主控。'
        return {
          name: 'bot:' + handle,
          token: token + ' ',
          hint,
          attachments: false,
          async submit() {
            return { kind: 'error', text: hint }
          },
        } satisfies CommandClaim
      }
      const item = (await choices(sid, handle, signal)).find((x) => JSON.parse(x.value).handle === handle)
      if (!item) throw Error('主控不可用，请重新选择')
      const target: Target & { spelling: string } = JSON.parse(item.value)
      if (parsed?.[2] && target.spelling !== token) throw Error('主控会话已变更，请通过 @ 重新选择收件人。')
      return claim(target, token)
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
        matchClaim: ({ sessionId }, token, signal) => match(sessionId, token, signal, true),
        async matchEnter({ sessionId }, line, signal) {
          const cmd = await match(sessionId, line.split(/\s/, 1)[0]!, signal, false)
          if (cmd) return { claim: cmd }
        },
      }),
    )
  })
}
