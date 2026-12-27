import type { Task, Member, Row, Team } from '../shared/schema.ts'

type Phase = Pick<Task, 'phase' | 'approved' | 'recovery'>
const labels = {
  blocked: '等待依赖',
  ready: '排队中',
  waiting: '待输入',
  review: '待验收',
  done: '已完成',
  failed: '失败',
  unknown: '待核对',
  running: '运行中',
  cancelled: '已取消',
}
export const needsPlan = (a: Phase) => !a.approved && (a.phase === 'ready' || a.phase === 'blocked')
export function status(a: Phase) {
  if (a.recovery?.state === 'assessing') return '主控核对'
  if (a.recovery?.state === 'fixing' && a.phase === 'running') return '修复中'
  return needsPlan(a) ? '待批准' : labels[a.phase]
}

const phaseIcons = {
  blocked: 'blocked',
  ready: 'play',
  waiting: 'chat',
  review: '任务',
  done: 'check',
  failed: 'failed',
  unknown: 'unknown',
  running: 'running',
  cancelled: 'cancelled',
} as const
export function taskState(a: Phase & Partial<Pick<Task, 'vacancy'>>) {
  if (a.recovery?.state === 'assessing') return { icon: 'running', label: status(a) } as const
  if (a.phase === 'blocked' && a.vacancy) return { icon: 'plus', label: '确认分配' } as const
  return { icon: needsPlan(a) ? '审批' : phaseIcons[a.phase], label: status(a) } as const
}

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

type LinkTask = Pick<Task, 'sid' | 'id' | 'result' | 'phase' | 'created'>
type Post = Team['messages'][number]
export function linkPreview(from: LinkTask, to: LinkTask, messages: readonly Post[]) {
  // Never show an unrelated team post on an edge. Reused sessions may
  // exchange untagged messages in several rounds, so enforce a lower bound.
  const since = Math.max(from.created, to.created)
  const related = messages.findLast((m) => {
    if (m.from === 'system' || !m.text.trim()) return false
    const pair =
      !!from.sid &&
      !!to.sid &&
      from.sid !== to.sid &&
      ((m.from === from.sid && m.to === to.sid) || (m.from === to.sid && m.to === from.sid))
    if (!m.task) return pair && m.at >= since
    if (m.task !== from.id && m.task !== to.id) return false
    return (
      pair ||
      (m.task === from.id && (!m.to || m.to === '*' || m.to === to.sid)) ||
      (m.task === to.id && m.from === from.sid && (!m.to || m.to === '*' || m.to === to.sid))
    )
  })
  const update = messages.findLast((m) => m.from === 'system' && m.task === from.id)
  const delivered = from.phase === 'done' && from.result.trim()
  if (related)
    return {
      label: '消息',
      sender: related.from,
      receiver: related.to,
      text: related.text,
      at: related.at,
    }
  if (delivered)
    return { label: '前置交付', sender: from.sid, receiver: to.sid, text: from.result, at: update?.at }
  if (update) return { label: '任务动态', sender: 'system', receiver: '', text: update.text, at: update.at }
  return { label: '依赖', sender: from.sid, receiver: to.sid, text: '暂无关联消息', at: undefined }
}

type SummaryTask = Pick<Task, 'sid' | 'id' | 'phase' | 'result' | 'started'>
export function nodeMessage(tasks: readonly SummaryTask[], posts: readonly Post[], sid = tasks[0]?.sid) {
  const ids = new Set(tasks.map((t) => t.id))
  const latest = posts.findLast(
    (m) =>
      m.from !== 'system' &&
      !!m.text.trim() &&
      (m.task ? ids.has(m.task) : !!sid && (m.from === sid || m.to === sid)),
  )
  if (latest) {
    const receipt = latest.text.match(/^收到团队回执[：:，,][\s\S]*?交付文本为[：:]\s*([\s\S]+)/)
    return {
      label: latest.from === sid ? '发出' : latest.to === sid ? '收到' : '关联消息',
      text: receipt?.[1]?.replaceAll('**', '') ?? latest.text,
      at: latest.at,
    }
  }
  const update = posts.findLast((m) => m.from === 'system' && ids.has(m.task))
  const finished = tasks
    .filter((t) => t.phase === 'done' && t.result.trim())
    .sort((a, b) => b.started - a.started)[0]
  if (finished && (!update || update.task === finished.id))
    return { label: '交付', text: finished.result, at: update?.at }
  return update
    ? { label: '动态', text: update.text, at: update.at }
    : { label: '消息', text: '暂无关联消息', at: undefined }
}
export function actionable(a: Pick<Task, 'phase' | 'approved' | 'vacancy'>) {
  return (
    needsPlan(a) ||
    a.phase === 'review' ||
    a.phase === 'waiting' ||
    a.phase === 'unknown' ||
    (a.phase === 'blocked' && !!a.vacancy)
  )
}
