import { Identity, shortTime } from './post.tsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { type Team, type Task, type Row, engine, names } from '../shared/schema.ts'
import { AgentIcon } from './icons.tsx'
import { Glyph } from './glyph.tsx'
import { linkPreview, taskState } from './presentation.ts'
import { card, dependencyLayout } from './layout.ts'

type Props = {
  team: Team
  row: (sid: string) => Row | undefined
  who: (sid: string) => string
  dir: (wid: string) => string
  inspect: (a: Task, member: boolean, side: boolean) => void
  inspectingMember: boolean
  active: string
  toggle?: React.ReactNode
  empty: React.ReactNode
}
type Camera = { x: number; y: number; scale: number }
export function Canvas({ team, row, who, dir, inspect, active, inspectingMember, empty, toggle }: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const marker = 'sat' + useId().replace(/[^a-z0-9]/gi, '')
  const [size, resize] = useState({ w: 800, h: 500 })
  const [camera, move] = useState<Camera>()
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [hover, preview] = useState<{ from: string; to: string }>()
  const topology = JSON.stringify(team.tasks.map(({ id, deps }) => ({ id, deps })))
  const vertical = size.w < 550
  const graph = useMemo(() => dependencyLayout(JSON.parse(topology), vertical), [topology, vertical])
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => move(undefined), [vertical])
  const { w, h } = size
  const scale = Math.max(0.68, Math.min(1, w / graph.width, (h - 48) / graph.height))
  const view = camera ?? {
    x: Math.max(0, (w - graph.width * scale) / 2),
    y: Math.max(0, (h - 42 - graph.height * scale) / 2),
    scale,
  }
  const { x, y, scale: k } = view
  const byId = new Map(team.tasks.map((t) => [t.id, t]))
  const from = hover && byId.get(hover.from),
    to = hover && byId.get(hover.to)
  const message = from && to ? linkPreview(from, to, team.messages) : undefined
  const origin = from && graph.positions.get(from.id),
    target = to && graph.positions.get(to.id)
  const center =
    origin && target
      ? {
          x: x + ((origin.x + target.x + card.width) * k) / 2,
          y: y + ((origin.y + target.y + card.height) * k) / 2,
        }
      : undefined
  const tipWidth = Math.min(312, w - 16)
  function zoom(by: number, px = w / 2, py = h / 2) {
    const next = Math.max(0.2, Math.min(2, k * by))
    move({ x: px - ((px - x) * next) / k, y: py - ((py - y) * next) / k, scale: next })
  }
  useEffect(() => {
    const el = frame.current!
    function wheel(e: WheelEvent) {
      if (!team.tasks.length) return
      e.preventDefault()
      const b = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY * 0.01), e.clientX - b.x, e.clientY - b.y)
      else move({ x: x - e.deltaX, y: y - e.deltaY, scale: k })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  return (
    <div
      className="sat-surface"
      ref={frame}
      role="region"
      aria-label="任务依赖图"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && hover) {
          preview(undefined)
          e.stopPropagation()
          return
        }
        if (e.target !== e.currentTarget) return
        const dx = e.key === 'ArrowLeft' ? 60 : e.key === 'ArrowRight' ? -60 : 0
        const dy = e.key === 'ArrowUp' ? 60 : e.key === 'ArrowDown' ? -60 : 0
        if (dx || dy) {
          e.preventDefault()
          move({ x: x + dx, y: y + dy, scale: k })
        }
        if (e.key === 'Home') move(undefined)
      }}
      onPointerDown={(e) => {
        if (!team.tasks.length || e.button !== 0 || (e.target as Element).closest('button')) return
        preview(undefined)
        drag.current = { id: e.pointerId, x: e.clientX - x, y: e.clientY - y }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d?.id === e.pointerId) move({ x: e.clientX - d.x, y: e.clientY - d.y, scale: k })
      }}
      onLostPointerCapture={() => {
        drag.current = null
      }}
    >
      {!team.tasks.length ? (
        empty
      ) : (
        <>
          <div
            className="sat-world"
            style={{
              width: graph.width,
              height: graph.height,
              transform: 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')',
            }}
          >
            <svg
              width={graph.width}
              height={graph.height}
              className="sat-edges"
              role="group"
              aria-label="任务依赖"
            >
              <defs>
                <marker
                  id={marker}
                  markerUnits="userSpaceOnUse"
                  markerWidth="9"
                  markerHeight="10"
                  refX="9"
                  refY="5"
                  orient="auto"
                >
                  <path
                    d="M1 1 L7 5 L1 9"
                    fill="none"
                    stroke="var(--sub)"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.35"
                  />
                </marker>
              </defs>
              {graph.edges.map((e) => {
                const src = byId.get(e.from)!,
                  dst = byId.get(e.to)!
                const hot = hover?.from === e.from && hover.to === e.to
                const activeLink = hot || active === e.from || active === e.to
                const running = src.phase === 'running' || dst.phase === 'running'
                const peek = () => preview({ from: e.from, to: e.to })
                return (
                  <g
                    key={e.from + ':' + e.to}
                    className="sat-edge"
                    data-hot={activeLink || undefined}
                    data-live={running || undefined}
                    data-done={src.phase === 'done' || undefined}
                  >
                    <path d={e.path} className="sat-line-base" markerEnd={'url(#' + marker + ')'} />
                    <path d={e.path} className="sat-flow" pathLength={100} />
                    <path
                      d={e.path}
                      className="sat-line-hit"
                      role="button"
                      tabIndex={0}
                      aria-label={src.title + ' → ' + dst.title + '，查看最新消息'}
                      aria-describedby={hot ? marker + 'tip' : undefined}
                      onPointerEnter={(ev) => {
                        if (!drag.current && ev.pointerType !== 'touch') peek()
                      }}
                      onPointerLeave={(ev) => {
                        if (ev.pointerType !== 'touch') preview(undefined)
                      }}
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        peek()
                      }}
                      onFocus={peek}
                      onBlur={() => preview(undefined)}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') {
                          ev.preventDefault()
                          peek()
                        }
                      }}
                    />
                  </g>
                )
              })}
            </svg>
            {team.tasks.map((a) => {
              const pos = graph.positions.get(a.id)!
              const r = row(a.sid),
                v = a.vacancy
              const pending = v && a.phase === 'blocked'
              const state = taskState(a)
              const workspace = v ? names[v.engine] : r ? dir(r.wid) : '不可用'
              const label = r ? who(a.sid) : v?.role || '会话不可用'
              const show = (member: boolean) => inspect(a, member, x + (pos.x + card.width / 2) * k > w / 2)
              return (
                <section
                  className="sat-node"

                  data-phase={a.phase}
                  key={a.id}
                  data-void={pending || undefined}
                  data-current={active === a.id || undefined}
                  onFocus={(e) => {
                    if (
                      !e.currentTarget.matches(':focus-within') ||
                      !(e.target as Element).matches(':focus-visible')
                    )
                      return
                    if (
                      pos.x * k + x < 0 ||
                      (pos.x + card.width) * k + x > w ||
                      pos.y * k + y < 0 ||
                      (pos.y + card.height) * k + y > h
                    )
                      move({
                        x: w / 2 - (pos.x + card.width / 2) * k,
                        y: h / 2 - (pos.y + card.height / 2) * k,
                        scale: k,
                      })
                  }}
                  style={{ left: pos.x, top: pos.y, ...card }}
                >
                  <button
                    className="sat-person"
                    aria-expanded={!!r && active === a.id && inspectingMember}
                    onClick={() => show(!!r)}
                    title={label + ' · ' + workspace}
                    aria-label={label}
                  >
                    {v ? <Glyph name="plus" /> : <AgentIcon agent={engine(r?.provider ?? '')} />}
                    <span>{label}</span>

                    <Glyph name="down" />
                  </button>
                  <button
                    className="sat-body"
                    aria-expanded={active === a.id && !inspectingMember}
                    onClick={() => show(false)}
                    title={[a.title, state.label, workspace].join(' · ')}
                    aria-label={[a.title, state.label, workspace].join(' ')}
                  >
                    <span
                      key={state.icon}
                      className="sat-indicator"
                      data-icon={state.icon}
                      title={state.label}
                    >
                      <Glyph name={state.icon} />
                    </span>
                    <strong>{a.title}</strong>
                    <small title={workspace}>{pending ? '确认分配' : workspace}</small>
                  </button>
                </section>
              )
            })}
          </div>
          {message && center && from && to && (
            <div
              id={marker + 'tip'}
              role="tooltip"
              className="sat-link-tip"
              style={{
                width: tipWidth,
                left: Math.max(8, Math.min(w - tipWidth - 8, center.x - tipWidth / 2)),
                ...(center.y > h / 2
                  ? { bottom: Math.max(6, h - center.y + 15) }
                  : { top: Math.max(6, center.y + 15) }),
              }}
            >
              <div className="sat-tip-people">
                <Identity id={message.sender} row={row} who={who} />
                {message.receiver && (
                  <>
                    <Glyph name="arrow" />
                    <Identity id={message.receiver} row={row} who={who} />
                  </>
                )}
              </div>
              <div className="sat-tip-data">
                <span className="sat-tag">{message.label}</span>
                <span>
                  {from.title} → {to.title}
                </span>
                {message.at && <time>{shortTime(message.at)}</time>}
              </div>
              <p>{message.text}</p>
            </div>
          )}
          <div className="sat-zoom">
            <button aria-label="缩小" onClick={() => zoom(0.85)}>
              −
            </button>
            <button title="恢复布局" onClick={() => move(undefined)}>
              {Math.round(k * 100)}%
            </button>
            <button aria-label="放大" onClick={() => zoom(1 / 0.85)}>
              +
            </button>
            <button
              aria-label="显示全图"
              onClick={() => {
                const f = Math.max(0.01, Math.min(w / graph.width, (h - 48) / graph.height, 1))
                move({ scale: f, x: (w - graph.width * f) / 2, y: (h - 48 - graph.height * f) / 2 })
              }}
            >
              <Glyph name="fit" />
            </button>
            {toggle}
          </div>
        </>
      )}
    </div>
  )
}
