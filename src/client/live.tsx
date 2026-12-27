import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CommandClaim, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { useEffect, useState } from 'react'
import type { BridgeRemote } from '../shared/bridge-remote.ts'
import { pending, type Delivery, type LiveTarget } from '../shared/live.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { clientValue } from './client-state.ts'

const names = { claude: 'Claude Code', codex: 'Codex' }
const states = { active: '在线', busy: '忙碌', idle: '空闲', waiting: '待处理' }
const phases = {
  sending: '发送中',
  sent: '等待回信',
  queued: '已排队',
  waiting: '等待原会话确认',
  rejected: '未送达',
  unknown: '回复未确认',
  reply: '已回复',
}
function destination(t: LiveTarget) {
  return names[t.engine] + ' · ' + t.name + ' · ' + t.badge
}

// DSH renders and persists the literal spelling, not CommandClaim.name.
// Keep the single-use credential in the submit closure only.
export function liveSpelling(t: LiveTarget) {
  const slug = t.name.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^-+|-+$/g, '')
  return '/本机@' + (Array.from(slug).slice(0, 16).join('') || t.engine) + '#' + t.badge
}

export function installLive(ctx: Context, remote: BridgeRemote) {
  ctx.inject(['inputTriggers'], (scope) => {
    const sessions = scope.sessions as unknown as ISessions
    const updated = clientValue({ sid: '' })
    const selectAgain = '请删除旧收件人，再通过 @ 选择本机活跃会话。'
    const blocked = (token: string): CommandClaim => ({
      name: '请重选本机会话',
      token: token + ' ',
      hint: selectAgain,
      attachments: false,
      async submit() {
        return { kind: 'error', text: selectAgain }
      },
    })
    function claim(sid: SessionId, t: LiveTarget): CommandClaim {
      return {
        name: '@' + t.name.slice(0, 22) + ' · ' + t.badge,
        token: liveSpelling(t) + ' ',
        attachments: false,
        hint: '发送给 ' + destination(t) + '，只传本条文字',
        async submit(args, actx, files) {
          const binding = sessions.binding(sid)
          if (!binding || sessions.sessionOf(actx) !== binding.session || sessions.subagentAddress(sid))
            return { kind: 'error', text: selectAgain }
          if (files.length || !args.trim() || args.length > 5000)
            return { kind: 'error', text: '请单独输入 1–5000 字纯文本。' }
          try {
            const r = await remote.live({ action: 'send', sid, pin: t.pin, text: args })
            if (r.ok && r.value.kind === 'error') return { kind: 'error', text: r.value.note }
            if (r.ok && r.value.kind === 'deliveries') return { kind: 'success' }
          } catch {
            // An interrupted RPC can still have been accepted. Refresh, never replay.
          } finally {
            updated.publish({ sid })
          }
          return { kind: 'error', text: '连接中断，请核对回执和原会话后再决定是否重发。' }
        },
      }
    }
    const source: InputTriggerSource = {
      name: 'bridge-live',
      trigger: '@',
      order: 18,
      showGroupTitle: false,
      async candidates({ sessionId }, { query, position, signal }) {
        if (
          position !== 'leading' ||
          signal.aborted ||
          !sessions.binding(sessionId) ||
          sessions.subagentAddress(sessionId) ||
          query.length > 200
        )
          return []
        const r = await remote.live({ action: 'find', sid: sessionId, query }, signal)
        if (!r.ok || r.value.kind !== 'choices' || signal.aborted) return []
        return r.value.rows.map((t) => ({
          section: '发消息给本机活跃会话',
          name: t.name + ' · ' + t.badge,
          description: [names[t.engine], t.folder !== t.name && t.folder, states[t.status]]
            .filter(Boolean)
            .join(' · '),
          icon: () => <AgentIcon agent={t.engine} />,
          value: JSON.stringify({ sid: sessionId, target: t }),
        }))
      },
      onPick({ candidate, session, position }) {
        if (position !== 'leading' || !candidate.value) return 'handled'
        const { sid, target } = JSON.parse(candidate.value)
        if (sid !== session.sessionId || !sessions.binding(sid)) return 'handled'
        return { claim: claim(sid, target) }
      },
    }
    scope.effect(() => scope.inputTriggers.registerSource(source))
    // Only a real pick grants a send. Pasted text and restored drafts must
    // neither contact another process nor leak their private route to a model.
    scope.effect(() =>
      scope.inputTriggers.registerSource({
        name: 'bridge-live-draft',
        trigger: '/',
        showGroupTitle: false,
        async candidates() {
          return []
        },
        onPick() {
          return 'handled'
        },
        async matchClaim(_, token) {
          if (token.startsWith('/本机@')) return blocked(token)
        },
        async matchEnter(_, line) {
          if (line.startsWith('/本机@')) return { claim: blocked(line.split(/\s/, 1)[0]!) }
        },
      }),
    )
    scope.slots.inject('conversation.input.dock', () =>
      scope.slots.register(
        { name: 'conversation.input.dock', id: 'bridge-live', order: 28 },
        function Inbox({ sessionId }: PropsRuntime<'conversation.input.dock'>) {
          const refresh = updated.useValue()
          return (
            <Receipts
              key={sessionId}
              remote={remote}
              sid={sessionId}
              change={refresh.sid === sessionId ? refresh : undefined}
              reload={() => updated.publish({ sid: sessionId })}
            />
          )
        },
      ),
    )
  })
}

function Receipts({
  remote,
  sid,
  change,
  reload,
}: {
  remote: BridgeRemote
  sid: string
  change?: object
  reload(): void
}) {
  const [rows, set] = useState<Delivery[]>([])
  const [picked, select] = useState('')
  const [open, expand] = useState(true)
  const [offline, disconnected] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let attempts = 0
    async function refresh() {
      try {
        const r = await remote.live({ action: 'read', sid }, ctrl.signal)
        if (ctrl.signal.aborted) return
        if (r.ok && r.value.kind === 'deliveries') {
          const list = r.value.rows
          set(list)
          disconnected(false)
          attempts = 0
          if (list.some(pending)) timer = setTimeout(refresh, 1100)
          return
        }
        if (r.ok) {
          set([])
          return
        }
      } catch {}
      if (ctrl.signal.aborted) return
      disconnected(true)
      if (++attempts <= 3) timer = setTimeout(refresh, attempts * 1500)
    }
    if (change) {
      select('')
      expand(true)
    }
    void refresh()
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [remote, sid, change])
  const i = Math.max(
    0,
    rows.findIndex((r) => r.target.pin === picked),
  )
  const d = rows[i]
  if (!d) return null
  const t = d.target
  const title = destination(t)
  const state = offline ? '连接中断' : phases[d.phase]
  return (
    <section className="sab-live" aria-label="本机会话回执" data-pending={pending(d)} data-phase={d.phase}>
      <div className="sab-live-row">
        <Action
          type="button"
          title={(open ? '收起' : '展开') + '与 ' + title + ' 的消息'}
          aria-expanded={open}
          className="sab-live-summary"
          onClick={() => expand(!open)}
        >
          <AgentIcon agent={t.engine} />
          <strong>{t.name}</strong>
          <span className="sab-live-id">{t.badge}</span>
          <span role="status">{state}</span>
          <Glyph name="down" />
        </Action>
        {rows.length > 1 && (
          <>
            <IconAction
              name="back"
              label="查看上一条回执"
              disabled={i === rows.length - 1}
              onClick={() => select(rows[i + 1]!.target.pin)}
            />
            <span>
              {rows.length - i}/{rows.length}
            </span>
            <IconAction
              name="arrow"
              label="查看下一条回执"
              disabled={!i}
              onClick={() => select(rows[i - 1]!.target.pin)}
            />
          </>
        )}
        {offline ? (
          <IconAction name="history" label="重新查询回执，不重发消息" onClick={reload} />
        ) : (
          !pending(d) && (
            <IconAction
              name="close"
              label="关闭这条回执"
              onClick={async () => {
                await remote.live({ action: 'dismiss', sid, pin: t.pin }).catch(() => undefined)
                reload()
              }}
            />
          )
        )}
      </div>
      {open && (
        <div className="sab-live-body" key={t.pin}>
          <div className="sab-live-question">{d.question}</div>
          <div aria-live="polite" dir="auto">
            {d.text ||
              (offline
                ? '等待恢复连接，消息不会自动重发。'
                : d.phase === 'waiting'
                  ? '请在目标会话中处理审批或待答问题。'
                  : '')}
          </div>
        </div>
      )}
    </section>
  )
}
