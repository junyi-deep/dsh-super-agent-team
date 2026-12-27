import { useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Overview } from '../shared/overview.ts'
import type { Sheet } from './desk.tsx'
import { lanes, type scopeDesk } from './desk-view.ts'
import { Elapsed } from './desk-time.tsx'
import { Action } from './action.tsx'
import { Glyph } from './glyph.tsx'
import { stamp } from './workflow-common.tsx'
import { botTimers, type BotSchedules } from './bot-schedules.ts'

export { createBotSchedules, type BotSchedules } from './bot-schedules.ts'

const groups = ['attention', 'running', 'todo', 'done'] as const
const icons = {
  attention: 'bell',
  running: 'running',
  todo: 'blocked',
  done: 'check',
  timer: 'history',
} as const

function MiniCard({
  group,
  count,
  children,
}: {
  group: keyof typeof icons
  count: number
  children: ReactNode
}) {
  const [open, toggle] = useState(true)
  const id = useId()
  const title = group === 'timer' ? '定时任务' : lanes[group]
  return (
    <section className="sat-mini" data-group={group}>
      <h3>
        <Action
          type="button"
          className="sat-mini-toggle"
          title={(open ? '收起' : '展开') + title + ' · ' + count + ' 项'}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => toggle(!open)}
        >
          <Glyph name={icons[group]} solid />
          {title}
          <small>{count}</small>
          <Glyph name="down" />
        </Action>
      </h3>
      <div className="sat-mini-list" id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  )
}

type Props = {
  view: ReturnType<typeof scopeDesk>
  tid: string
  show: (page: Sheet) => void
  schedules: BotSchedules
  timers?: Overview['timers']
}

export function BotTasks({ view, tid, show, schedules, timers }: Props) {
  const { tasks, failed } = useSyncExternalStore(schedules.subscribe, schedules.getSnapshot)
  const team = view.teams.find((t) => t.id === tid)
  if (!team || view.byId.get(team.leader)?.wid !== team.wid) return null

  const clock = botTimers(tasks, timers, tid, team.leader)
  const cards = view.cards.filter((c) => c.tid === tid && c.group !== 'archived')
  if (!cards.length && !clock.length && !failed) return null

  return (
    <aside key={tid} className="sat-bot-tasks" aria-label={team.name + ' 的任务'}>
      {groups.map((group) => {
        const items = cards.filter((c) => c.group === group)
        if (!items.length) return null
        return (
          <MiniCard key={group} group={group} count={items.length}>
            {items.map((c) => {
              const label = [
                '查看需求',
                c.code,
                c.title,
                view.isUnread(c) && '有新成果',
                c.reason || c.status,
                c.activity,
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <Action
                  type="button"
                  className="sat-mini-item"
                  data-unread={view.isUnread(c)}
                  key={c.mid}
                  title={label}
                  aria-label={label}
                  onClick={() => show({ kind: 'request', tid, mid: c.mid })}
                >
                  <span>{c.title}</span>
                  <small>
                    {c.reason ||
                      (group === 'running' && c.startedAt ? (
                        <Elapsed start={c.startedAt} />
                      ) : group === 'running' && c.total ? (
                        c.done + '/' + c.total
                      ) : (
                        c.code
                      ))}
                  </small>
                </Action>
              )
            })}
          </MiniCard>
        )
      })}
      {clock.length > 0 && (
        <MiniCard group="timer" count={clock.length}>
          {clock.map((entry) => (
            <div className="sat-mini-time" key={entry.source + entry.id}>
              <span>{entry.title}</span>
              <small>
                {entry.source} ·{' '}
                {entry.active ? (
                  '本轮已触发'
                ) : (
                  <time dateTime={new Date(entry.at).toISOString()}>{stamp(entry.at)}</time>
                )}
                {entry.source === '工作流' && !!entry.interval && ' · 每 ' + entry.interval + ' 分钟'}
              </small>
            </div>
          ))}
        </MiniCard>
      )}
      {failed && (
        <Action
          type="button"
          className="sat-mini-retry"
          title="重新读取 DSH 定时任务"
          onClick={() => void schedules.refresh()}
        >
          <Glyph name="refresh" /> 定时任务加载失败，重试
        </Action>
      )}
    </aside>
  )
}
