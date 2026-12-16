import { DecisionContext, NativeRequest, usePendingOutlets } from './approval.tsx'
import { Action } from './action.tsx'
import type {
  ConversationSessionSlotProps,
  DraftSnapshot,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { createPortal } from 'react-dom'
import {
  useEffect,
  useSyncExternalStore,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  FactoryLocalComponentPropsOf,
  PropsRenderFactories,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { Glyph } from './glyph.tsx'

// An embedded Conversation ordinarily mounts its own composer. The host owns
// one Lexical editor per session. Suppress the extra frame only in this factory
// occurrence and use its other local slot to render the stock session view.
const TranscriptOnly = createContext(false)
export function ComposerFrame({ children }: { children: ReactNode }) {
  return useContext(TranscriptOnly) ? null : children
}

function NativeTranscript({
  renderSlot,
}: FactoryLocalComponentPropsOf<'conversation.content', 'widthControls'>) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    let lastHeight = 0
    const observer = new ResizeObserver(() => {
      if (!el.clientHeight) return
      const following = lastHeight > 0 && el.scrollHeight - el.scrollTop - lastHeight < 4
      lastHeight = el.clientHeight
      // Count the two reserved gutters toward the host's horizontal padding.
      // Overlay scrollbars consume no layout width.
      el.style.setProperty('--sat-gutter', (el.offsetWidth - el.clientWidth) / 2 + 'px')
      el.style.setProperty('--dsh-conversation-viewport-height', el.clientHeight + 'px')
      if (following) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <TranscriptOnly.Provider value={false}>
      <div ref={ref} className="sat-transcript" data-conversation-scroll="">
        {renderSlot('conversation.session', { view: 'chat' })}
      </div>
    </TranscriptOnly.Provider>
  )
}
const decisionSlots = { widthControls: NativeRequest }
const slots = { widthControls: NativeTranscript }
const embedded = {
  variant: 'embedded' as const,
  phase: 'active' as const,
  hero: false,
  onWorkspaceSelected: async () => {},
}
// A Conversation cannot contain another instance of its own factory.
// The session header is a sibling of the main Conversation. It provides the
// session scope, while the outlet below the graph owns the portal geometry.
const targets = new Map<string, HTMLElement>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function SessionTranscript({
  sessionId,
  renderFactorySlot,
  bindDraftPersistence,
  actions,
  inputActions,
}: PropsRenderFactories &
  Pick<ConversationSessionSlotProps, 'sessionId' | 'bindDraftPersistence' | 'actions' | 'inputActions'>) {
  const target = useSyncExternalStore(subscribe, () => targets.get(sessionId))
  // rc.1 has a single draft writer. The embedded session releases it
  // on unmount even while the main one remains mounted. Restore the host
  // binding after that cleanup, including rich references and command chips.
  const opened = useRef(false)
  useEffect(() => {
    if (target) {
      opened.current = true
      return
    }
    if (!opened.current) return
    const release = bindDraftPersistence((draft: DraftSnapshot) => actions.setDraft(draft))
    inputActions.persistDraft()
    return release
  }, [target, bindDraftPersistence, actions, inputActions])
  const requests = usePendingOutlets()
  return (
    <>
      {requests
        .filter((r) => r.host.owner === sessionId)
        .map((r) =>
          createPortal(
            <TranscriptOnly.Provider value={true}>
              <DecisionContext.Provider value={r}>
                {renderFactorySlot('conversation.content', embedded, { slots: decisionSlots })}
              </DecisionContext.Provider>
            </TranscriptOnly.Provider>,
            r.target,
            r.sessionRef.sessionId,
          ),
        )}
      {target
        ? createPortal(
            <TranscriptOnly.Provider value={true}>
              {renderFactorySlot('conversation.content', embedded, { slots })}
            </TranscriptOnly.Provider>,
            target,
          )
        : null}
    </>
  )
}

type Props = { sessionId: string; running: boolean; failed: boolean; children: ReactNode }
export function SplitView({ sessionId, running, failed, children }: Props) {
  const outlet = useRef<HTMLElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(0)
  const [open, show] = useState(false)
  const [mounted, mount] = useState(false)
  useLayoutEffect(() => {
    const el = outlet.current
    if (!mounted || !el) return
    targets.set(sessionId, el)
    listeners.forEach((f) => f())
    return () => {
      if (targets.get(sessionId) === el) {
        targets.delete(sessionId)
        listeners.forEach((f) => f())
      }
    }
  }, [mounted, sessionId])
  const [fresh, mark] = useState(false)
  const [wanted, resize] = useState<number>()
  const drag = useRef<{ start: number; initial: number; moved: boolean } | undefined>(undefined)
  const last = useRef(running)
  useLayoutEffect(() => {
    if (!open && last.current && !running) mark(true)
    last.current = running
  }, [running, open])
  useLayoutEffect(() => {
    const root = frame.current!
    const observer = new ResizeObserver(() => setSize(root.clientHeight))
    observer.observe(root)
    return () => observer.disconnect()
  }, [])
  const max = Math.max(0, size - 172)
  const min = Math.min(108, max)
  const height = Math.min(max, Math.max(min, wanted ?? Math.round(size * 0.44)))
  const toggle = (next: boolean) => {
    if (next) {
      mount(true)
      mark(false)
    }
    show(next)
  }
  const label = failed && !running ? '对话异常' : running ? '正在回复' : fresh ? '有新回复' : '原生对话'
  return (
    <div ref={frame} className="sat-split">
      {children}
      <Action
        type="button"
        className="sat-handle"
        aria-label={open ? '收起原生对话' : '展开原生对话'}
        aria-expanded={open}
        title={(open ? '收起' : '展开') + '原生对话 · 上下拖动或使用方向键调整高度'}
        data-live={running || fresh || undefined}
        data-running={running || undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = {
            start: e.clientY,
            initial: open ? (outlet.current?.clientHeight ?? height) : 0,
            moved: false,
          }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const dy = d.start - e.clientY
          if (!d.moved && Math.abs(dy) < 4) return
          d.moved = true
          const h = d.initial + dy
          resize(Math.max(min, Math.min(max, h)))
          toggle(h > Math.min(min / 2, 32))
        }}
        onPointerCancel={() => {
          drag.current = undefined
        }}
        onClick={(e) => {
          if (!e.detail || !drag.current?.moved) toggle(!open)
          drag.current = undefined
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            if (e.key === 'ArrowDown' && (!open || height <= min)) toggle(false)
            else {
              resize(
                Math.min(max, Math.max(min, (open ? height : min - 32) + (e.key === 'ArrowUp' ? 32 : -32))),
              )
              toggle(true)
            }
          }
        }}
      >
        <span>
          <Glyph name={running ? 'running' : failed ? 'failed' : 'chat'} />
          {label}
          <Glyph name="down" />
        </span>
      </Action>
      {mounted && (
        <section
          ref={outlet}
          className="sat-native"
          aria-label="DSH 原生对话"
          hidden={!open}
          style={{ height }}
        />
      )}
    </div>
  )
}
