import { useId, useRef, useState } from 'react'
import { missionBlocker, missionRecords, type Group } from '../shared/missions.ts'
import type { State, Team } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { Glyph } from './glyph.tsx'
import type { Run } from './forms.tsx'

// Both the workspace desk and the session task menu use the same operation
// scope. Never silently approve a different revision after a live refresh.
export function MissionActions({
  data,
  team,
  root,
  cmd,
  deleted,
}: {
  data: State
  team: Team
  root: Group
  cmd: Run
  deleted?: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const description = useId()
  const [review, setReview] = useState<number>()
  const [busy, lock] = useState(false)
  const [reason, explain] = useState('')
  const records = missionRecords(data, team, root.id)
  const blocked = (action: 'archiveMission' | 'deleteMission') =>
    missionBlocker(data, team, root, action, records)
  const archive = blocked('archiveMission')
  const remove = blocked('deleteMission')
  const label = root.archived ? '取消归档' : '归档'
  const pending = records.jobs.filter((job) => job.phase === 'queued').length
  const attempts = root.steps.reduce((n, a) => n + a.attempt, 0)
  const impact = [
    root.units.length && root.units.length + ' 个子任务',
    root.steps.length && root.steps.length + ' 个步骤',
    attempts && attempts + ' 次尝试',
  ]
    .filter(Boolean)
    .join('、')
  const submit = async (action: 'archiveMission' | 'deleteMission') => {
    if (busy || blocked(action)) return
    if (action === 'deleteMission' && (review === undefined || review !== data.revision)) return
    lock(true)
    explain('')
    dialog.current?.close()
    try {
      const result = await cmd({
        action,
        team: team.id,
        mission: root.id,
        revision: data.revision,
        ...(action === 'archiveMission' ? { flag: !root.archived } : {}),
      })
      if (result?.ok && action === 'deleteMission') deleted?.()
    } finally {
      lock(false)
    }
  }
  return (
    <>
      {!root.dismissed && (
        <Action
          type="button"
          aria-label={label}
          aria-disabled={!!archive}
          title={archive || (root.archived ? '恢复到原状态，保留所有记录' : '移入归档列表，之后可以恢复')}
          disabled={busy}
          onClick={() => (archive ? explain(archive) : void submit('archiveMission'))}
        >
          <Glyph name={root.archived ? 'history' : 'bookmark'} />
          {label}
        </Action>
      )}
      <Action
        type="button"
        className="sat-remove-request"
        title={remove || '永久删除此需求及关联记录，先核对影响范围'}
        aria-label="永久删除"
        aria-haspopup="dialog"
        aria-disabled={!!remove}
        disabled={busy}
        onClick={() => {
          if (remove) return explain(remove)
          explain('')
          setReview(data.revision)
          dialog.current?.showModal()
          cancel.current?.focus()
        }}
      >
        <Glyph name="remove" />
        删除
      </Action>
      {reason && (reason === archive || reason === remove) && (
        <small className="sat-mission-reason" role="status">
          {reason}
        </small>
      )}
      <dialog
        ref={dialog}
        aria-label="确认永久删除需求"
        aria-describedby={description}
        className="sat-mission-delete"
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.stopPropagation()
        }}
        onClose={() => setReview(undefined)}
      >
        <h3>永久删除 {root.code}？</h3>
        <div id={description}>
          <strong>{root.title}</strong>
          <p>
            此需求{impact && '下的 ' + impact}及关联消息、需求记忆和前置关系将一并删除。
            {(pending > 0 || root.steps.some((a) => ['blocked', 'ready'].includes(a.phase))) &&
              '尚未派发的工作也会撤销。'}
          </p>
          <p>原生会话和文件会保留。删除后无法恢复。</p>
          {review !== undefined && review !== data.revision && (
            <p role="alert">任务状态已变化，请取消后重新核对。</p>
          )}
        </div>
        <div className="sat-line">
          <button type="button" ref={cancel} onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy || !!remove || review !== data.revision}
            onClick={() => void submit('deleteMission')}
          >
            确认永久删除
          </button>
        </div>
      </dialog>
    </>
  )
}
