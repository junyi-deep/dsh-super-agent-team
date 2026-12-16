import { needsPlan } from './presentation.ts'
import { useEffect, useState, type ReactNode } from 'react'
import { historical, type Group } from '../shared/missions.ts'
import type { Command, Task } from '../shared/schema.ts'
import { Action, Disclosure } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import type { Run } from './forms.tsx'

export function MissionItem({
  root: r,
  task,
  cmd,
  revision,
  locate,
  supplement,
  selected,
  showProgress,
}: {
  root: Group
  task: (a: Task) => ReactNode
  cmd: Run
  revision: number
  locate: () => void
  supplement?: () => void
  selected: boolean
  showProgress: boolean
}) {
  const [confirm, set] = useState<number>()
  const legacy = r.id === historical
  const attempts = r.steps.reduce((n, a) => n + a.attempt, 0)
  const act = (action: Command['action'], flag = true) => cmd({ action, flag, mission: r.id, revision })
  const open = confirm === revision
  const [expanded, expand] = useState(selected || !!r.hold)
  const [options, manage] = useState(false)
  useEffect(() => {
    if (selected || r.hold) expand(true)
  }, [selected, r.hold])
  const pending = r.steps.filter(needsPlan).length
  const label = legacy ? '历史任务' : '主任务 · ' + r.title
  return (
    <section className="sat-mission">
      <div className="sat-mission-head">
        <Action
          className="link sat-branch-toggle"
          aria-expanded={expanded}
          title={(expanded ? '收起' : '展开') + label + ' · ' + r.status}
          onClick={() => {
            expand(!expanded)
            manage(false)
            set(undefined)
          }}
        >
          <Glyph name="down" />
          <strong>{r.title}</strong>
          {showProgress && (
            <small>
              {r.completedSteps}/{r.steps.length}
            </small>
          )}
          <small className="sat-mission-state">{r.status === '待终验' ? '主任务待终验' : r.status}</small>
        </Action>
        {!r.archived && <IconAction name="outline" label="在任务树中查看" onClick={locate} />}
        {(!legacy || !!pending) && (
          <IconAction
            name="more"
            label={'更多操作 · ' + label}
            title={pending ? '更多操作 · 批准本组计划等' : '更多操作 · ' + label}
            aria-expanded={options}
            onClick={() => {
              manage(!options)
              set(undefined)
            }}
          />
        )}
      </div>
      {options && (
        <div className="sat-line sat-mission-actions">
          {!legacy && !r.accepted && supplement && (
            <IconAction name="chat" label="在原生对话补充此主任务的要求" onClick={supplement} />
          )}
          {!r.hold && pending > 0 && (
            <Action title={'批准此组待执行步骤 · ' + r.title} onClick={() => act('plan')}>
              批准本组计划 · {pending} 项
            </Action>
          )}
          {!legacy && (
            <IconAction
              name="remove"
              label="删除主任务和所属记录"
              onClick={() => set(open ? undefined : revision)}
            />
          )}
        </div>
      )}
      {expanded && (r.hold || (!legacy && r.ready)) && (
        <div className="sat-line sat-mission-actions">
          {r.hold && (
            <Action className="main" onClick={() => act('confirmScope')}>
              确认 {r.units.length} 项交付物
            </Action>
          )}
          {!legacy && !r.hold && r.ready && !r.archived && (
            <Action onClick={() => act('acceptMission', !r.accepted)}>
              {r.accepted ? '重新打开' : '最终验收通过'}
            </Action>
          )}
          {r.accepted && (
            <Action className="main" onClick={() => act('archiveMission', !r.archived)}>
              {r.archived ? '恢复' : '归档'}
            </Action>
          )}
          {r.accepted && !r.archived && (
            <Action
              onClick={() => {
                expand(false)
                manage(false)
                set(undefined)
              }}
            >
              保留
            </Action>
          )}
        </div>
      )}
      {open && (
        <div className="sat-delete" role="alert">
          将删除 {r.units.length} 个子任务、{r.steps.length} 个步骤、{attempts}{' '}
          次尝试及关联消息。保留原生会话和文件。
          <div className="sat-line">
            <Action onClick={() => set(undefined)}>取消</Action>
            <Action className="danger" onClick={() => act('deleteMission')}>
              确认删除
            </Action>
          </div>
        </div>
      )}
      {expanded && (
        <>
          {r.hold && (
            <p>
              {r.holdReason === 'approval-timeout' ? '工作流计划审批超时' : '超过 8 个独立交付物'}
              ，已暂停新步骤。请核对下方分组和验收条件。
            </p>
          )}
          {!legacy && r.request !== r.title && (
            <details>
              <Disclosure title="原始要求">原始要求</Disclosure>
              <pre>{r.request}</pre>
            </details>
          )}
          {r.units.map((u) =>
            r.units.length === 1 || legacy || (u.tasks.length === 1 && u.tasks[0]?.title === u.title) ? (
              <div key={u.id}>
                {!legacy && (u.tasks.length > 1 || u.title !== u.tasks[0]?.title) && (
                  <small>
                    {u.title} · {u.status}
                  </small>
                )}
                {u.tasks.map(task)}
              </div>
            ) : (
              <details key={u.id} className="sat-unit">
                <Disclosure title={u.title}>
                  {u.title}{' '}
                  <small>
                    {u.status} · {u.tasks.length} 步
                  </small>
                </Disclosure>
                {u.tasks.map(task)}
              </details>
            ),
          )}
        </>
      )}
    </section>
  )
}
export function StepRecords({
  a,
  groups,
  cmd,
  revision,
}: {
  a: Task
  groups: Group[]
  cmd: Run
  revision: number
}) {
  const root = groups.find((r) => r.id === a.mission)
  return (
    <>
      {root && (
        <small>
          {root.title} / {a.unit || a.title}
        </small>
      )}
      {!root && !['running', 'waiting'].includes(a.phase) && (
        <details>
          <Disclosure title="归入主任务">归入主任务</Disclosure>
          <form
            className="sat-step-group"
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              void cmd({
                action: 'group',
                task: a.id,
                mission: String(data.get('mission') || '') || undefined,
                unit: String(data.get('unit') || '').trim() || undefined,
                revision,
              })
            }}
          >
            <Choice
              name="mission"
              label="归入主任务"
              items={[
                { id: '', label: '新建主任务' },
                ...groups
                  .filter((r) => r.id !== historical && !r.archived && !r.accepted)
                  .map((r) => ({ id: r.id, label: r.title })),
              ]}
            />
            <input name="unit" maxLength={160} aria-label="交付物" placeholder="交付物名称（可选）" />
            <Action type="submit">归组</Action>
          </form>
        </details>
      )}
      {!!a.history?.length && (
        <details>
          <Disclosure title="执行记录">执行记录 · {a.history.length}</Disclosure>
          {a.history.map((h) => (
            <details key={h.number}>
              <Disclosure title={'尝试 ' + h.number}>
                第 {h.number} 次 · {h.note} · {h.tokens} tokens
              </Disclosure>
              <small>
                {h.sid} · {new Date(h.ended).toLocaleString()}
              </small>
              <pre>{h.result}</pre>
              {h.proof && <pre>{h.proof}</pre>}
            </details>
          ))}
        </details>
      )}
      {root && !root.archived && a.phase === 'done' && (
        <details>
          <Disclosure title="退回修改">退回修改</Disclosure>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void cmd({
                action: 'rework',
                mission: root.id,
                task: a.id,
                revision,
                text: String(new FormData(e.currentTarget).get('text') || '').trim() || undefined,
              })
            }}
          >
            <p>此步骤和依赖其产物的已交付步骤将重新执行，沿用团队审批模式。</p>
            <textarea name="text" aria-label="修改意见" placeholder="修改意见" rows={2} maxLength={4000} />
            <Action type="submit">确认退回</Action>
          </form>
        </details>
      )}
    </>
  )
}
