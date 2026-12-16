import { useState, useRef, useLayoutEffect } from 'react'
import { historical, type Group } from '../shared/missions.ts'
import { engine, type Row, type Task } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { actionable, taskState } from './presentation.ts'

type Props = {
  roots: Group[]
  focus: string
  row: (sid: string) => Row | undefined
  who: (sid: string) => string
  inspect: (task: Task) => void
}
export function TaskOutline({ roots, focus, row, who, inspect }: Props) {
  const [query, search] = useState('')
  const [filter, select] = useState('')
  const [closed, set] = useState(new Set<string>())
  const list = useRef<HTMLDivElement>(null)
  const current = roots.flatMap((r) => r.steps).find((a) => a.id === focus)
  const term = query.trim().toLowerCase()
  const actor = (a: Task) => a.vacancy?.role ?? who(a.sid)
  const matches = (a: Task) => {
    if (filter === 'todo') return actionable(a) || a.phase === 'failed'
    if (filter === 'active') return a.phase === 'running' || a.phase === 'waiting'
    if (filter === 'done') return a.phase === 'done'
    if (filter === 'open') return !['done', 'cancelled'].includes(a.phase)
    return true
  }
  const visible = roots
    .map((r) => {
      const units = r.units
        .map((u) => ({
          ...u,
          tasks: u.tasks.filter(
            (a) =>
              matches(a) &&
              (!term ||
                [r.title, u.title, a.title, actor(a), taskState(a).label].some((text) =>
                  text.toLowerCase().includes(term),
                )),
          ),
        }))
        .filter((u) => u.tasks.length)
      return { ...r, units, count: units.reduce((sum, u) => sum + u.tasks.length, 0) }
    })
    .filter((r) => r.count)
  const keys = visible.map((r) => r.id)
  const collapsed = keys.length > 0 && visible.every((r) => closed.has(r.id))
  function toggle(id: string) {
    const next = new Set(closed)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    set(next)
  }
  function reset() {
    search('')
    select('')
    set(new Set())
  }
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, filter])
  useLayoutEffect(() => {
    if (focus) list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [focus])
  const step = (a: Task) => {
    const state = taskState(a)
    const relation = current?.deps.includes(a.id) ? '前置' : a.deps.includes(focus) ? '后续' : ''
    const name = actor(a)
    const hint = [a.id === focus ? '收起详情' : '查看步骤', a.title, name, state.label, relation]
      .filter(Boolean)
      .join(' · ')
    return (
      <Action
        key={a.id}
        className="sat-step-row"
        title={hint}
        aria-current={focus === a.id}
        data-phase={state.icon === '审批' ? 'plan' : a.phase}
        onClick={() => inspect(a)}
      >
        <span className="sat-indicator" data-icon={state.icon}>
          <Glyph name={state.icon} solid />
        </span>
        <span className="sat-outline-name">{a.title}</span>
        {relation ? (
          <small className="sat-tag">{relation}</small>
        ) : a.deps.length ? (
          <small className="sat-pred" aria-label={a.deps.length + ' 个前置步骤'}>
            <Glyph name="关系" />
            {a.deps.length}
          </small>
        ) : null}
        <span className="sat-assignee">
          <AgentIcon agent={a.vacancy?.engine ?? engine(row(a.sid)?.provider ?? '')} />
          <span>{name}</span>
        </span>
        <small className="sat-outline-status">{state.label}</small>
      </Action>
    )
  }
  return (
    <section className="sat-outline" aria-label="任务树">
      <div className="sat-outline-bar">
        <label className="sat-search">
          <Glyph name="search" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              set(new Set())
            }}
            aria-label="搜索任务或成员"
            placeholder="搜索任务或成员"
          />
        </label>
        <Choice
          label="筛选任务状态"
          value={filter}
          onChange={(v) => {
            select(v)
            set(new Set())
          }}
          items={[
            { id: '', label: '全部状态' },
            { id: 'todo', label: '待处理' },
            { id: 'active', label: '执行中' },
            { id: 'open', label: '未完成' },
            { id: 'done', label: '已完成' },
          ]}
        />
        <small role="status">{visible.reduce((n, r) => n + r.count, 0)} 步</small>
        <IconAction
          name={collapsed ? 'unfold' : 'fold'}
          label={collapsed ? '展开全部任务' : '收起全部任务'}
          onClick={() => set(new Set(collapsed ? [] : keys))}
        />
      </div>
      <div className="sat-branches" ref={list}>
        {visible.map((r) => (
          <section key={r.id}>
            <Action
              className="sat-branch"
              title={(closed.has(r.id) ? '展开' : '收起') + '主任务 · ' + r.title}
              aria-expanded={!closed.has(r.id)}
              onClick={() => toggle(r.id)}
            >
              <Glyph name="down" />
              <strong className="sat-outline-name">{r.title}</strong>
              <small>{r.status === '待终验' ? '主任务待终验' : r.status}</small>
              <progress aria-label="步骤完成进度" max={r.steps.length} value={r.completedSteps} />
              <small>
                {r.completedSteps}/{r.steps.length}
              </small>
            </Action>
            {!closed.has(r.id) && (
              <div className="sat-twigs">
                {r.units.map((u) => {
                  const key = r.id + ':' + u.id
                  if (r.id === historical || (u.tasks.length === 1 && u.title === u.tasks[0]!.title))
                    return step(u.tasks[0]!)
                  return (
                    <section key={key}>
                      <Action
                        className="sat-branch sat-deliverable"
                        title={(closed.has(key) ? '展开' : '收起') + '子任务 · ' + u.title}
                        aria-expanded={!closed.has(key)}
                        onClick={() => toggle(key)}
                      >
                        <Glyph name="down" />
                        <span className="sat-outline-name">{u.title}</span>
                        <small>
                          {u.tasks.length} 步 · {u.status}
                        </small>
                      </Action>
                      {!closed.has(key) && <div className="sat-twigs">{u.tasks.map(step)}</div>}
                    </section>
                  )
                })}
              </div>
            )}
          </section>
        ))}
        {!visible.length && (
          <div className="sat-empty">
            <p>没有匹配的步骤</p>
            <Action onClick={reset}>清除筛选</Action>
          </div>
        )}
      </div>
    </section>
  )
}
