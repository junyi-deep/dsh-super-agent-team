import type { Task } from '../shared/schema.ts'
import { Glyph } from './glyph.tsx'

const states = {
  assessing: ['running', '核对中'],
  fixing: ['refresh', '交回执行者修复'],
  escalated: ['handoff', '转交给你'],
  resolved: ['check', '已交付修复结果'],
} as const

export function TaskRecovery({ task }: { task: Task }) {
  const recovery = task.recovery
  if (!recovery) return null
  const [icon, label] = states[recovery.state]
  const deadline = recovery.state === 'assessing' || (recovery.state === 'fixing' && task.phase === 'ready')
  const time = new Date(deadline ? recovery.until : recovery.at)
  return (
    <div className="sat-recovery" data-stage={recovery.state} role="status">
      <Glyph name={icon} />
      <span>
        {recovery.label} · {label}
      </span>
      <time dateTime={time.toISOString()}>
        {time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        {deadline ? ' 前处理' : ' 接手'}
      </time>
      {recovery.state !== 'resolved' && (
        <div>{[recovery.handoff ?? recovery.reason, recovery.feedback].filter(Boolean).join(' · ')}</div>
      )}
    </div>
  )
}
