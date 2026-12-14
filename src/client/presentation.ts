import type { Task, Member, Row } from '../shared/schema.ts'

type Phase = Pick<Task, 'phase' | 'approved'>
const labels = {
  blocked: '等待依赖',
  ready: '已就绪',
  waiting: '待输入',
  review: '待验收',
  done: '已完成',
  failed: '失败',
  unknown: '待核对',
  running: '运行中',
  cancelled: '已取消',
}
export const needsPlan = (a: Phase) => !a.approved && (a.phase === 'ready' || a.phase === 'blocked')
export const status = (a: Phase) => (needsPlan(a) ? '待批准' : labels[a.phase])

type Participant = Pick<Member, 'sid' | 'role' | 'wid'>
export function participant(
  id: string,
  members: Participant[],
  row: (sid: string) => Pick<Row, 'title'> | undefined,
  dir: (id: string) => string,
) {
  if (id === 'user') return '我'
  if (id === 'system') return '调度器'
  if (id === '*') return '全员'
  const m = members.find((x) => x.sid === id)
  const title = row(id)?.title
  if (!m) return title || '历史成员'
  const label = title || m.role
  const same = members.filter((x) => (row(x.sid)?.title || x.role) === label)
  if (same.length < 2) return label
  const suffix = same.filter((x) => dir(x.wid) === dir(m.wid)).length > 1 ? ' · ' + id.slice(-8) : ''
  return label + ' · ' + dir(m.wid) + suffix
}

export function roleLabel(role: string, title: string) {
  return title === role || title.startsWith(role + ' · ') ? title : role + ' · ' + title
}
