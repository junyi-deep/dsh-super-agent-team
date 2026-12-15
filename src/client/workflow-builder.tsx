import { useState, type FormEvent } from 'react'
import { autoApproves, type Snapshot } from '../shared/schema.ts'
import type { Workflow, WorkflowDefinition } from '../shared/workflow.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { Choice } from './choice.tsx'
import { status } from './presentation.ts'
import { localTime, roots, sessionOption, workspace, type Run } from './workflow-common.tsx'

export const names = { timer: '定时', task: '任务状态', message: '团队留言', manual: '手动或 API' } as const
type Trigger = WorkflowDefinition['trigger']

export function Builder({
  view,
  run,
  initial,
  close,
}: {
  view: Snapshot
  run: Run
  initial?: Workflow
  close: () => void
}) {
  const teams = view.data.teams
  const [tid, team] = useState(initial?.team ?? teams[0]?.id ?? '')
  const t = teams.find((t) => t.id === tid)
  const [kind, trigger] = useState(initial?.trigger.kind ?? 'timer')
  const [initialTime] = useState(() => localTime(new Date(Date.now() + 300000)))
  const [issue, fail] = useState('')
  const [task, setTask] = useState(initial?.trigger.kind === 'task' ? initial.trigger.task : '')
  const people = roots(view).filter((r) =>
    t?.members.some((m) => m.sid === r.id && m.wid === r.wid && ['work', 'manage'].includes(m.level)),
  )
  const [steps, update] = useState<WorkflowDefinition['steps']>(
    () =>
      initial?.steps.map(({ text, sid, review }) => ({ text, sid, review })) ?? [
        { text: '', sid: '', review: 'self' },
      ],
  )
  const setStep = (i: number, patch: Partial<WorkflowDefinition['steps'][number]>) =>
    update((prev) => prev.map((v, j) => (i === j ? { ...v, ...patch } : v)))
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const at = new Date(field('at')).getTime()
    fail('')
    if (!t || steps.some((a) => !people.some((r) => r.id === a.sid) || !a.text.trim()))
      return fail('请为每一步选择可执行的成员并填写要求')
    if (kind === 'task' && !t.tasks.some((a) => a.id === task)) return fail('请选择触发任务')
    if (kind === 'timer' && (!Number.isFinite(at) || at < Date.now() - 60000))
      return fail('请检查首次执行时间')
    if (!field('name') || (kind === 'message' && !field('match'))) return fail('请填写名称和触发条件')
    const trigger: Trigger =
      kind === 'timer'
        ? { kind, at, interval: Number(field('interval')) }
        : kind === 'task'
          ? { kind, task, phase: field('phase') === 'failed' ? 'failed' : 'done' }
          : kind === 'message'
            ? { kind, match: field('match') }
            : { kind }
    if (
      await run({
        action: 'create',
        revision: view.data.revision,
        definition: {
          name: field('name'),
          team: tid,
          steps,
          trigger,
          approvalMinutes: Number(field('timeout')),
        },
      })
    )
      close()
  }
  return (
    <form className="sat-wf-form" onSubmit={submit}>
      <div className="sat-wf-grid">
        <label>
          工作流名称
          <input
            required
            maxLength={160}
            name="name"
            autoFocus
            defaultValue={initial?.name}
            placeholder="每日构建检查"
          />
        </label>
        <div>
          <small>团队</small>
          <Choice
            label="选择团队"
            value={tid}
            items={teams.map((t) => ({ id: t.id, label: t.name + ' · ' + workspace(view, t.wid) }))}
            onChange={(id) => {
              team(id)
              setTask('')
              update(steps.map((a) => ({ ...a, sid: '' })))
            }}
          />
        </div>
        <div>
          <small>触发条件</small>
          <Choice
            label="触发条件"
            items={Object.entries(names).map(([id, label]) => ({ id, label }))}
            value={kind}
            onChange={(v) => trigger(v as Trigger['kind'])}
          />
        </div>
        <label>
          审批超时（分钟，0 不限）
          <input
            type="number"
            name="timeout"
            min={0}
            max={43200}
            required
            defaultValue={initial?.approvalMinutes ?? 0}
          />
        </label>
        {kind === 'timer' && (
          <>
            <label>
              首次执行 · 本地时间
              <input type="datetime-local" name="at" required defaultValue={initialTime} />
            </label>
            <label>
              间隔（分钟，0 仅一次）
              <input
                name="interval"
                type="number"
                min={0}
                max={525600}
                required
                defaultValue={initial?.trigger.kind === 'timer' ? initial.trigger.interval : 0}
              />
            </label>
          </>
        )}
        {kind === 'task' && (
          <>
            <div>
              <small>触发任务</small>
              <Choice
                label="选择触发任务"
                value={task}
                placeholder="请选择现有任务"
                items={t?.tasks.map((a) => ({ id: a.id, label: a.title + ' · ' + status(a) })) ?? []}
                onChange={setTask}
              />
            </div>
            <div>
              <small>目标状态</small>
              <Choice
                label="选择任务状态"
                name="phase"
                items={[
                  { id: 'done', label: '已完成' },
                  { id: 'failed', label: '执行失败' },
                ]}
                defaultValue={initial?.trigger.kind === 'task' ? initial.trigger.phase : 'done'}
              />
            </div>
          </>
        )}
      </div>
      {kind === 'message' && (
        <label>
          你的团队留言全文
          <input
            name="match"
            maxLength={160}
            required
            defaultValue={initial?.trigger.kind === 'message' ? initial.trigger.match : ''}
            placeholder="仅匹配保存后你的新留言，不指定收件人或任务"
          />
        </label>
      )}
      {kind === 'manual' && <p>保存后可点播放按钮，或通过已授权的 DSH API 触发。</p>}
      {steps.map((step, i) => (
        <div key={i} className="sat-wf-step">
          <div className="sat-wf-row">
            <span>{i + 1}</span>
            <div className="sat-wf-fill">
              <Choice
                label={'第 ' + (i + 1) + ' 步执行者'}
                placeholder="选择执行者"
                items={people.map((r) => sessionOption(view, r))}
                value={step.sid}
                onChange={(sid) => setStep(i, { sid })}
              />
            </div>
            <label className="sat-wf-check">
              <input
                type="checkbox"
                checked={step.review === 'human'}
                onChange={(e) => setStep(i, { review: e.target.checked ? 'human' : 'self' })}
              />
              人工验收
            </label>
            {steps.length > 1 && (
              <IconAction
                name="remove"
                label={'移除第 ' + (i + 1) + ' 步'}
                onClick={() => update(steps.filter((_, j) => i !== j))}
              />
            )}
          </div>
          <textarea
            aria-label={'第 ' + (i + 1) + ' 步要求'}
            maxLength={12000}
            placeholder={i ? '上一环节交付后，继续…' : '交给这个成员做什么？'}
            required
            rows={2}
            value={step.text}
            onChange={(e) => setStep(i, { text: e.target.value })}
          />
        </div>
      ))}
      {!people.length && <p>所选团队暂无可执行成员，请在团队中添加执行者。</p>}
      <small>
        {t && autoApproves(t) ? '团队计划将自动放行' : '派发前需在团队中批准计划'} · 工具权限跟随各会话。DSH
        关闭期间错过的定时任务仅补一次。
      </small>
      {issue && <p role="alert">{issue}</p>}
      <div className="sat-wf-bar">
        <Action
          type="button"
          title="添加接续步骤，最多八步"
          disabled={steps.length === 8}
          onClick={() => update([...steps, { text: '', sid: '', review: 'self' }])}
        >
          <Glyph name="plus" />
          下一步
        </Action>
        <span className="sat-wf-fill" />
        <Action type="button" onClick={close}>
          取消
        </Action>
        <Action className="main" type="submit" disabled={!people.length}>
          保存
        </Action>
      </div>
    </form>
  )
}
