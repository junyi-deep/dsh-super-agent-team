import { useDescendants } from './descendants.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { Action } from './action.tsx'
import { Identity, shortTime } from './post.tsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { type Team, type Task, type Row, engine, names } from '../shared/schema.ts'
import { AgentIcon } from './icons.tsx'
import { Glyph } from './glyph.tsx'
import { actionable, nodeMessage, linkPreview, taskState } from './presentation.ts'
import { card, dependencyLayout, memberGraph, memberTopology, rosterLayout } from './layout.ts'

type Props = {
  remote: TeamRemote
  open: (id: string) => void
  team: Team
  row: (sid: string) => Row | undefined
  who: (sid: string) => string
  dir: (wid: string) => string
  inspect: (id: string, view: '执行会话' | '任务详情' | '会话请求', side: boolean) => void
  includeRoster: boolean
  approve: (task: Task, side: boolean) => void
  inspectingMember: boolean
  active: string
  toggle?: React.ReactNode
  empty: React.ReactNode
}
type Camera = { x: number; y: number; scale: number }
export function Canvas({
  remote,
  open,
  team,
  row,
  who,
  dir,
  inspect,
  includeRoster,
  approve,
  active,
  inspectingMember,
  empty,
  toggle,
}: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const marker = 'sat' + useId().replace(/[^a-z0-9]/gi, '')
  const [size, resize] = useState({ w: 800, h: 500 })
  const [camera, move] = useState<Camera>()
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [hover, preview] = useState<{ from: string; to: string }>()
  const [expanded, reveal] = useState(new Set<string>())
  const members = team.members.map((m) => m.sid)
  const roster = includeRoster ? [team.leader, ...members] : team.tasks.length ? [team.leader] : []
  const { nodes, pairs } = memberGraph(team.tasks, expanded, roster)
  const [folded, fold] = useState(new Set<string>())
  function toggleGroup(key: string) {
    const next = new Set(folded)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    fold(next)
  }
  const storage = 'sat:direction:' + team.id
  const [direction, orient] = useState(() => {
    try {
      return localStorage.getItem(storage)
    } catch {
      return null
    }
  })
  const sessions = Array.from(nodes.values(), (n) => n.sid).filter(
    (id) => id && row(id) && !row(id)?.archived,
  )
  const children = useDescendants(remote, sessions, sessions.filter((id) => row(id)?.running).join(','))
  for (const g of nodes.values()) {
    const sid = g.sid
    g.height =
      39 +
      23 +
      (folded.has(g.id) ? 0 : Math.min(4, g.tasks.length) * 29) +
      (sid ? 23 + (folded.has('children:' + g.id) ? 0 : Math.min(4, children[sid]?.length ?? 0) * 29) : 0) +
      (expanded.has(g.id) ? 64 : 0)
  }
  const topology = JSON.stringify(memberTopology(nodes.values(), team.leader, members))
  const [across, down] = useMemo(() => {
    const entries: ReturnType<typeof memberTopology> = JSON.parse(topology)
    const arrange = entries.some((n) => n.deps.length) ? dependencyLayout : rosterLayout
    return [arrange(entries, false), arrange(entries, true)] as const
  }, [topology])
  const fit = (g: typeof across) => Math.min(1, size.w / g.width, (size.h - 48) / g.height)
  const vertical = direction ? direction === 'vertical' : size.w < 550 || fit(down) > fit(across) + 0.04
  const graph = vertical ? down : across
  const everything = Array.from(nodes.keys()).every((id) => expanded.has(id))
  const previews = useMemo(
    () =>
      graph.edges.map(({ from, to }) => {
        return pairs
          .get(from)
          ?.get(to)
          ?.map(({ source, target }) => ({
            source,
            target,
            message: linkPreview(source, target, team.messages),
          }))
          .sort(
            (a, b) =>
              Number(b.message.label === '消息') - Number(a.message.label === '消息') ||
              (b.message.at ?? b.target.created) - (a.message.at ?? a.target.created),
          )[0]
      }),
    [graph, team.tasks, team.messages],
  )
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) resize({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    move(undefined)
    preview(undefined)
  }, [vertical])
  const { w, h } = size
  const scale = Math.max(0.42, fit(graph))
  const view = camera ?? {
    x: Math.max(0, (w - graph.width * scale) / 2),
    y: Math.max(0, (h - 42 - graph.height * scale) / 2),
    scale,
  }
  const { x, y, scale: k } = view
  const info = hover && previews[graph.edges.findIndex((e) => e.from === hover.from && e.to === hover.to)]
  const from = info?.source,
    to = info?.target,
    message = info?.message
  const origin = hover && graph.positions.get(hover.from),
    target = hover && graph.positions.get(hover.to)
  const center =
    hover && origin && target
      ? {
          x: x + ((origin.x + target.x + card.width) * k) / 2,
          y:
            y +
            ((origin.y + target.y + (nodes.get(hover.from)!.height + nodes.get(hover.to)!.height) / 2) * k) /
              2,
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
      if (!nodes.size) return
      if (!e.ctrlKey && !e.metaKey && (e.target as Element).closest('.sat-node-tasks[data-scroll]')) return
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
      aria-label="成员关系和任务依赖图"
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
        if (
          !nodes.size ||
          e.button !== 0 ||
          (e.target as Element).closest('button,.sat-node-tasks[data-scroll]')
        )
          return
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
      {!nodes.size ? (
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
              aria-label="实线表示主控与成员的关系，箭头表示任务依赖"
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
              {graph.edges.map((e, i) => {
                const links = pairs.get(e.from)?.get(e.to)
                if (!links) {
                  const member = nodes.get(e.to)!
                  return (
                    <path
                      key={e.from + ':' + e.to}
                      d={e.path}
                      className="sat-member-link"
                      data-hot={active === e.to || member.tasks.some((a) => a.id === active) || undefined}
                    >
                      <title>{'主控成员 · ' + who(member.sid)}</title>
                    </path>
                  )
                }
                const { source: src, target: dst } = previews[i]!
                const hot = hover?.from === e.from && hover.to === e.to
                const activeLink = hot || links.some((l) => l.source.id === active || l.target.id === active)
                const running = links.some(
                  (l) => l.source.phase === 'running' || l.target.phase === 'running',
                )
                const peek = () => preview({ from: e.from, to: e.to })
                return (
                  <g
                    key={e.from + ':' + e.to}
                    className="sat-edge"
                    data-hot={activeLink || undefined}
                    data-live={running || undefined}
                    data-done={links.every((l) => l.source.phase === 'done') || undefined}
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
            {Array.from(nodes.values(), (group) => {
              const { id, sid, height, tasks } = group
              const pos = graph.positions.get(id)!
              const a = tasks[0]
              const r = row(sid)
              const v = a?.vacancy
              const member = team.members.find((m) => m.sid === sid)
              const lead = !!sid && sid === team.leader
              const workspace = v ? names[v.engine] : r ? dir(r.wid) : '不可用'
              const label = r ? who(sid) : v?.role || member?.role || '会话不可用'
              const selected = active === id || tasks.some((t) => t.id === active)
              const side = x + (pos.x + card.width / 2) * k > w / 2
              const focusNode = (e: React.FocusEvent<HTMLElement>) => {
                if (!(e.target as Element).matches(':focus-visible')) return
                if (
                  pos.x * k + x < 0 ||
                  (pos.x + card.width) * k + x > w ||
                  pos.y * k + y < 0 ||
                  (pos.y + height) * k + y > h
                )
                  move({
                    x: w / 2 - (pos.x + card.width / 2) * k,
                    y: h / 2 - (pos.y + height / 2) * k,
                    scale: k,
                  })
              }
              const descendants = children[sid]
              const childKey = 'children:' + id
              const groupButton = (key: string, name: string, count: string | number) => (
                <Action
                  className="sat-node-fold"
                  title={(folded.has(key) ? '展开' : '收起') + name + ' · ' + label}
                  aria-expanded={!folded.has(key)}
                  onClick={() => toggleGroup(key)}
                >
                  <span>
                    {name} · {count}
                  </span>
                  <Glyph name="down" />
                </Action>
              )
              const decision =
                tasks.find((t) => t.phase === 'waiting') ??
                (r?.pending ? (tasks.find((t) => t.phase === 'running') ?? a) : tasks.find(actionable))
              const shown = expanded.has(id)
              const toggleMessage = () => {
                const next = new Set(expanded)
                if (shown) next.delete(id)
                else next.add(id)
                reveal(next)
              }
              const note = shown ? nodeMessage(tasks, team.messages, sid) : undefined
              return (
                <section
                  className="sat-node"
                  key={id}
                  data-void={!!v || undefined}
                  data-current={selected || undefined}
                  onFocus={focusNode}
                  style={{ left: pos.x, top: pos.y, width: card.width, height }}
                >
                  <div className="sat-node-head">
                    <Action
                      className="sat-person"
                      aria-expanded={!!r && selected && inspectingMember}
                      aria-disabled={!r && !a}
                      onClick={() => {
                        if (r) inspect(id, '执行会话', side)
                        else if (a) inspect(a.id, '任务详情', side)
                      }}
                      title={
                        (r ? (lead ? '查看主控 · ' : '查看成员 · ') : v ? '确认分配 · ' : '会话不可用 · ') +
                        label +
                        ' · ' +
                        workspace
                      }
                      aria-label={lead ? '主控 · ' + label : label}
                    >
                      {v ? (
                        <Glyph name="plus" />
                      ) : (
                        <AgentIcon agent={engine(r?.provider ?? member?.provider ?? '')} />
                      )}
                      <span>{label}</span>
                      {lead && <small className="sat-lead">主控</small>}
                      <Glyph name="down" />
                    </Action>
                    {(decision || !!r?.pending) && (
                      <Action
                        className="sat-icon sat-approval"
                        aria-label={'处理审批 · ' + label}
                        title={'处理审批或待输入 · ' + (r?.pending ? label : decision?.title)}
                        onClick={() => (decision ? approve(decision, side) : inspect(id, '会话请求', side))}
                      >
                        <Glyph name="审批" />
                      </Action>
                    )}
                    <Action
                      className="sat-icon"
                      aria-label={(shown ? '隐藏' : '显示') + label + '的最新消息'}
                      aria-pressed={shown}
                      onClick={toggleMessage}
                    >
                      <Glyph name="preview" />
                    </Action>
                    {sid && r && !r.archived && (
                      <Action
                        className="sat-icon sat-open-session"
                        aria-label={'打开 DSH 对话 · ' + label}
                        title={'打开 DSH 对话 · ' + label}
                        onClick={() => open(sid)}
                      >
                        <Glyph name="chat" />
                      </Action>
                    )}
                  </div>
                  {tasks.length ? (
                    groupButton(id, '任务', tasks.length)
                  ) : (
                    <div className="sat-node-idle">
                      <span>
                        {!r || r.archived
                          ? '不可用'
                          : r.pending
                            ? '待确认'
                            : r.running
                              ? '运行中'
                              : '暂无任务'}
                      </span>
                      <small>
                        {member?.role && member.role !== label && !lead ? member.role : workspace}
                      </small>
                    </div>
                  )}
                  {!!tasks.length && !folded.has(id) && (
                    <div className="sat-node-tasks" data-scroll={tasks.length > 4 || undefined}>
                      {tasks.map((task) => {
                        const state = taskState(task)
                        return (
                          <Action
                            key={task.id}
                            className="sat-body"
                            data-phase={task.phase}
                            aria-expanded={task.id === active && !inspectingMember}
                            onClick={() => inspect(task.id, '任务详情', side)}
                            title={['查看任务', task.title, state.label, workspace].join(' · ')}
                            aria-label={[task.title, state.label, workspace].join(' ')}
                          >
                            <span key={state.icon} className="sat-indicator" data-icon={state.icon}>
                              <Glyph name={state.icon} solid />
                            </span>
                            <strong>{task.title}</strong>
                            <small>{v ? '确认分配' : workspace}</small>
                          </Action>
                        )
                      })}
                    </div>
                  )}
                  {sid &&
                    groupButton(
                      childKey,
                      '子代理',
                      descendants === null
                        ? '读取失败'
                        : (descendants?.length ?? (r?.archived || !r ? '不可用' : '…')),
                    )}
                  {!folded.has(childKey) && !!descendants?.length && (
                    <div className="sat-node-tasks" data-scroll={descendants.length > 4 || undefined}>
                      {descendants.map((d) => {
                        const available = d.mode === 'one-shot' || d.mode === 'continuable'
                        const state =
                          d.activity === 'running'
                            ? '运行中'
                            : d.activity === 'inactive'
                              ? '空闲'
                              : d.activity
                        return (
                          <Action
                            key={d.parent + ':' + d.id}
                            className="sat-body"
                            title={
                              (available ? '打开原生子代理' : '只读记录') + ' · ' + d.label + ' · ' + state
                            }
                            aria-disabled={!available}
                            onClick={() => {
                              if (available) open(d.id)
                            }}
                          >
                            <Glyph name={d.mode === 'continuable' ? 'chat' : 'lock'} />
                            <strong>{d.label}</strong>
                            <small>{state}</small>
                          </Action>
                        )
                      })}
                    </div>
                  )}
                  {note && (
                    <Action
                      className="sat-node-note"
                      onClick={toggleMessage}
                      title={'点击隐藏最新消息 · ' + note.text.slice(0, 160)}
                    >
                      <span>
                        {note.label}
                        {note.at ? ' · ' + shortTime(note.at) : ''}
                        <Glyph name="close" />
                      </span>
                      <span>{note.text}</span>
                    </Action>
                  )}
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
            <Action aria-label="缩小" onClick={() => zoom(0.85)}>
              −
            </Action>
            <Action title="恢复布局" onClick={() => move(undefined)}>
              {Math.round(k * 100)}%
            </Action>
            <Action aria-label="放大" onClick={() => zoom(1 / 0.85)}>
              +
            </Action>
            <Action
              aria-label="显示全图"
              onClick={() => {
                const f = Math.max(0.01, Math.min(w / graph.width, (h - 48) / graph.height, 1))
                move({ scale: f, x: (w - graph.width * f) / 2, y: (h - 48 - graph.height * f) / 2 })
              }}
            >
              <Glyph name="fit" />
            </Action>
            <Action
              aria-label={vertical ? '切换到横向排列' : '切换到纵向排列'}
              onClick={() => {
                const next = vertical ? 'horizontal' : 'vertical'
                orient(next)
                try {
                  localStorage.setItem(storage, next)
                } catch {}
              }}
            >
              <Glyph name={vertical ? 'horizontal' : 'vertical'} />
            </Action>
            <Action
              aria-label={everything ? '隐藏全部节点消息' : '显示全部节点消息'}
              aria-pressed={everything}
              onClick={() => {
                move(undefined)
                reveal(everything ? new Set() : new Set(nodes.keys()))
              }}
            >
              <Glyph name="消息" />
            </Action>
            {toggle}
          </div>
        </>
      )}
    </div>
  )
}
