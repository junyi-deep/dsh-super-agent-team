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
