import { autoApproves, engine, type Team } from '../shared/schema.ts'
import { Action, Disclosure } from './action.tsx'
import { AgentIcon } from './icons.tsx'
import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { UiSessionService } from '@deepseek-ai/dsh-client-ui-session/client'
import type { FactoryLocalComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    superAgentDecision: unknown
  }
}
export type DecisionHost = {
  owner: string
  sessions: ISessions
  pending: UiSessionService['pendingInteractions']
}

// The switch only changes the team's planning policy. It never writes ACP
// settings or answers a permission request on behalf of a session.
export function PlanApproval({
  team,
  busy,
  change,
}: {
  team: Team
  busy: boolean
  change: (enabled: boolean) => void
}) {
  const enabled = autoApproves(team)
  const manual = team.mode === 'manual'
  const providers = new Set(team.members.filter((m) => m.level !== 'read').map((m) => engine(m.provider)))
  const description = manual
    ? '手动模式下需逐项批准'
    : enabled
      ? '新计划自动放行，已有待审批项保持不变'
      : '新计划经你确认后再执行'
  return (
    <section className="sat-plan-policy" aria-label="团队审批策略">
      <Action
        type="button"
        role="switch"
        aria-label="自动审批新计划"
        aria-checked={enabled}
        aria-disabled={manual || busy}
        title={
          manual
            ? '先切换到协作或自主模式'
            : enabled
              ? '改为逐组确认新计划'
              : '允许后续计划自动派发，可能消耗模型额度'
        }
        onClick={() => {
          if (!busy && !manual) change(!enabled)
        }}
      >
        <span>
          <strong>自动审批新计划</strong>
          <small>{description}</small>
        </span>
        <span className="sat-track" aria-hidden="true" />
      </Action>
      <details>
        <Disclosure title="工具权限和内核命令">工具权限 · 跟随各内核</Disclosure>
        <p>
          工具调用按成员会话的原生模式处理，DSH 工具仍受宿主权限限制。需要选择、填写或人工验收时，仍由你确认。
        </p>
        {providers.has('claude') && (
          <p>
            <AgentIcon agent="claude" /> Claude Code 的 Auto 自动判断权限，Manual 先询问，Accept edits
            自动接受文件编辑，Plan 先规划。Bypass permissions 会跳过权限询问。
          </p>
        )}
        {providers.has('opencode') && (
          <p>
            <AgentIcon agent="opencode" /> OpenCode 的 build 遵循配置执行工具，plan 仅做规划。
          </p>
        )}
        {[...providers].some((p) => p !== 'dsh') && (
          <p>
            在成员会话输入框下方点击当前模式，选择「Agent 命令」可查阅该内核公布的命令。输入 / 显示 DSH
            的命令和技能。
          </p>
        )}
      </details>
    </section>
  )
}

// Keep the actual DSH question/permission handler in its original session.
// The native chain, not this plugin, owns choices, deadlines and decisions.
export function PendingCard({ host, id, open }: { host: DecisionHost; id: string; open: () => void }) {
  const [ref, set] = useState<SessionReference>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let alive = true
    set(undefined)
    fail(false)
    let retained: SessionReference | undefined
    try {
      retained = host.sessions.retain(id as SessionReference['sessionId'], {
        source: 'superAgentDecision',
        facets: { conversation: true },
      })
      void retained.ready.then(
        () => {
          if (alive) set(retained)
        },
        () => {
          if (alive) fail(true)
        },
      )
    } catch {
      fail(true)
    }
    return () => {
      alive = false
      retained?.release()
    }
  }, [id, host.sessions])
  const fallback = (
    <button type="button" onClick={open}>
      前往原生会话处理
    </button>
  )
  const [target, mount] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (!target || !ref || ref.sessionId !== id) return
    const item = { target, host, sessionRef: ref, open }
    update([...outlets, item])
    return () => update(outlets.filter((x) => x !== item))
  }, [target, ref, host.owner, id])
  return (
    <div className="sat-decision">
      {error ? fallback : !ref ? <p>正在连接执行会话…</p> : <div ref={mount} />}
    </div>
  )
}

type Outlet = { host: DecisionHost; target: HTMLElement; sessionRef: SessionReference; open: () => void }
let outlets: Outlet[] = []
const listeners = new Set<() => void>()
function update(next: Outlet[]) {
  outlets = next
  listeners.forEach((fn) => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function usePendingOutlets() {
  return useSyncExternalStore(subscribe, () => outlets)
}
export const DecisionContext = createContext<Outlet | null>(null)
export function NativeRequest({
  SessionProvider,
  renderSlotChain,
}: FactoryLocalComponentPropsOf<'conversation.content', 'widthControls'>) {
  const {
    host: { pending },
    sessionRef,
    open,
  } = useContext(DecisionContext)!
  const fallback = (
    <button type="button" onClick={open}>
      前往原生会话处理
    </button>
  )
  const { sessionId, binding } = sessionRef
  const interaction = useSyncExternalStore(
    (fn) => pending.subscribe(fn),
    () => pending.getSnapshot(),
  ).get(sessionId)
  const session = useSyncExternalStore(
    (fn) => binding.session.subscribe(fn),
    () => binding.session.getSnapshot(),
  )
  if (!interaction || interaction.sessionId !== sessionId) return <>{fallback}</>
  return (
    <SessionProvider session={sessionRef} empty={() => fallback}>
      {renderSlotChain(
        'conversation.composer',
        { sessionId, session, pendingInteraction: interaction },
        { fallback },
      )}
    </SessionProvider>
  )
}
