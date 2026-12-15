import { useCallback, useEffect, useRef, useState } from 'react'
import type { Snapshot, Team } from '../shared/schema.ts'
import type { Workflow, WorkflowDefinition, WorkflowRequest } from '../shared/workflow.ts'
import { Action, Disclosure } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { status } from './presentation.ts'
import { Builder, names } from './workflow-builder.tsx'
import { Confirm, stamp, teamTarget, type Props, type Data } from './workflow-common.tsx'
import { Sessions, Queue } from './workflow-sessions.tsx'

const tabs = ['工作流', '会话分组', '消息队列'] as const

export function Workflows({ remote, open }: Props) {
  const [tab, choose] = useState<(typeof tabs)[number]>('工作流')
  const [view, set] = useState<Snapshot>()
  const [error, warn] = useState('')
  const [notice, notify] = useState('')
  const [busy, lock] = useState(false)
  const [target, queue] = useState('')
  const serial = useRef(0)
  const sending = useRef(false)
  const refresh = useCallback(async () => {
    const n = ++serial.current
    try {
      const r = await remote.snapshot({})
      if (!r.ok) throw r.error
      if (n === serial.current) {
        set(r.value)
        warn('')
      }
    } catch {
      if (n === serial.current) warn('无法读取当前状态，请刷新后重试')
    }
  }, [remote])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden && !sending.current) void refresh()
    }, 4500)
    return () => {
      serial.current++
      clearInterval(timer)
    }
  }, [refresh])
  async function run(request: WorkflowRequest) {
    if (sending.current) return false
    sending.current = true
    lock(true)
    notify('')
    try {
      const r = await remote.workflow(request)
      if (!r.ok) throw r.error
      notify(r.value.note)
      await refresh()
      return r.value.ok
    } catch {
      notify('未能确认操作结果，请刷新核对')
      return false
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const data = view && { view, run, open }
  const held = new Set(view?.data.workflows?.holds.map((h) => h.sid)).size
  return (
    <div className="sat-workflows">
      <div className="sat-wf-nav">
        <div role="group" aria-label="工作流与队列">
          {tabs.map((label) => (
            <Action
              key={label}
              aria-pressed={tab === label}
              onClick={() => {
                choose(label)
                notify('')
              }}
            >
              {label}
              {label === '会话分组' && held > 0 ? ' · ' + held : ''}
            </Action>
          ))}
        </div>
        <IconAction
          name={busy ? 'running' : 'refresh'}
          label="刷新工作流和会话"
          disabled={busy}
          onClick={() => void refresh()}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">正在读取会话…</p>}
      {data && (
        <fieldset disabled={busy} aria-busy={busy}>
          <div hidden={tab !== '工作流'} className="sat-wf-list">
            <FlowList {...data} />
          </div>
          {tab === '会话分组' && (
            <Sessions
              {...data}
              inspect={(sid) => {
                queue(sid)
                choose('消息队列')
                notify('')
              }}
            />
          )}
          {tab === '消息队列' && (
            <Queue key={target} {...data} remote={remote} target={target} change={queue} />
          )}
        </fieldset>
      )}
      {notice && (
        <div className="sat-wf-feedback" role="status">
          <span>{notice}</span>
          <IconAction name="close" label="关闭操作提示" onClick={() => notify('')} />
        </div>
      )}
    </div>
  )
}

type Trigger = WorkflowDefinition['trigger']
function describe(trigger: Trigger, t?: Team) {
  switch (trigger.kind) {
    case 'manual':
      return names.manual
    case 'message':
      return '留言匹配「' + trigger.match + '」'
    case 'task':
      return (
        (t?.tasks.find((a) => a.id === trigger.task)?.title ?? '任务已删除') +
        ' · ' +
        (trigger.phase === 'done' ? '完成后' : '失败后')
      )
    case 'timer':
      return stamp(trigger.at) + (trigger.interval ? ' · 每 ' + trigger.interval + ' 分钟' : '')
  }
}
const phase = { armed: '待触发', active: '处理中', blocked: '待核对', done: '已完成' }
function FlowList({ view, run, open }: Data) {
  const [creating, create] = useState(false)
  const [copy, duplicate] = useState<Workflow>()
  const { revision, teams } = view.data,
    flows = view.data.workflows?.flows ?? []
  const control = (id: string, op: 'pause' | 'resume' | 'delete' | 'fire') =>
    run({ action: 'control', id, op, revision })
  return (
    <>
      <div className="sat-wf-bar">
        <span className="sat-wf-fill">本机工作流 · {flows.length}</span>
        {!creating && (
          <Action
            title="创建本机工作流"
            disabled={!teams.length}
            onClick={() => {
              duplicate(undefined)
              create(true)
            }}
          >
            <Glyph name="plus" />
            新建
          </Action>
        )}
      </div>
      {!teams.length && <p>请先在工作区会话中编队，再选择团队和执行者。</p>}
      {creating && <Builder view={view} run={run} initial={copy} close={() => create(false)} />}
      {!!teams.length && !creating && !flows.length && (
        <p>可定时派发，也可在任务完成、失败或收到你的指定留言时接续下一步。</p>
      )}
      {flows
        .slice()
        .reverse()
        .map((f) => {
          const t = teams.find((t) => t.id === f.team)
          const sid = t && teamTarget(view, t)
          const tasks = t?.tasks.filter((a) => a.mission === f.history.at(-1)?.mission && !!a.mission) ?? []
          const detail = f.expired && t?.missions?.find((m) => m.id === f.history.at(-1)?.mission)?.hold
          const label =
            f.paused && f.phase !== 'done'
              ? '已暂停'
              : detail
                ? '审批超时'
                : f.phase === 'active'
                  ? status(
                      tasks.find((a) => a.phase !== 'done') ?? tasks[0] ?? { phase: 'done', approved: true },
                    )
                  : phase[f.phase]
          return (
            <div className="sat-wf-entry" key={f.id}>
              <div className="sat-wf-row">
                <div className="sat-wf-fill">
                  <strong>{f.name}</strong>
                  <small>
                    {t?.name} · {describe(f.trigger, t)}
                  </small>
                </div>
                <span className="sat-wf-tag">{label}</span>
                {f.phase === 'armed' && f.trigger.kind === 'manual' && !f.paused && (
                  <IconAction
                    name="play"
                    label={'触发一次 · ' + f.name}
                    disabled={t?.paused}
                    onClick={() => void control(f.id, 'fire')}
                  />
                )}
                {f.phase !== 'done' &&
                  (f.paused || f.phase === 'blocked' ? (
                    <IconAction
                      name="play"
                      label={'恢复工作流 · ' + f.name}
                      onClick={() => void control(f.id, 'resume')}
                    />
                  ) : (
                    <IconAction
                      name="pause"
                      label="暂停后续触发，保留已创建的任务"
                      onClick={() => void control(f.id, 'pause')}
                    />
                  ))}
                {sid && (
                  <IconAction
                    name="任务"
                    label={'打开团队任务与审批 · ' + t?.name}
                    onClick={() => open(sid, f.team)}
                  />
                )}
              </div>
              {(detail || f.phase === 'blocked') && <p>{f.note}</p>}
              <details>
                <Disclosure title={f.name + ' 的执行步骤与记录'}>
                  {f.steps.length} 步 ·{' '}
                  {f.history.length ? '最近运行 ' + stamp(f.history.at(-1)!.at) : '尚未运行'}
                </Disclosure>
                {f.steps.map((a, i) => (
                  <div key={i} className="sat-wf-step">
                    <small>
                      {i + 1} · {view.sessions.find((r) => r.id === a.sid)?.title ?? '会话不可用'}
                      {a.review === 'human' ? ' · 人工验收' : ''}
                    </small>
                    {a.text}
                  </div>
                ))}
                {f.trigger.kind === 'manual' && (
                  <small>
                    工作流 ID · <code>{f.id}</code>
                  </small>
                )}
                {f.history
                  .slice()
                  .reverse()
                  .map((h) => {
                    const steps = t?.tasks.filter((a) => a.mission === h.mission) ?? []
                    return (
                      <small key={h.mission}>
                        {stamp(h.at)} · {steps.map(status).join(' → ') || '本轮任务已删除'}
                      </small>
                    )
                  })}
                <div className="sat-wf-bar">
                  <Action
                    disabled={creating}
                    onClick={() => {
                      duplicate(f)
                      create(true)
                    }}
                  >
                    复制为新流程
                  </Action>
                  <Confirm label="删除工作流，保留已创建的任务" action={() => control(f.id, 'delete')} />
                </div>
              </details>
            </div>
          )
        })}
    </>
  )
}
