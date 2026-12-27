import { randomUUID } from 'node:crypto'
import { autoApproves, type Command, type Task, type State, type Team, type Job } from '../shared/schema.ts'
import { missionBlocker, missionRecords, unitsOf } from '../shared/missions.ts'

export type AssignmentScope = { key: string; title: string }

// Use the host's structured goal, or the current turn if there is no goal.
// Unit names alone are not unique across projects or even across requests.
export function assignmentScope(
  events: readonly { type: string; data: unknown }[],
): AssignmentScope | undefined {
  const change = events.findLast((e) => e.type === 'goal/change')
  const goal = (change?.data as { goal?: { id?: string; phase?: string; objective?: string } })?.goal
  if (goal?.phase === 'active' && typeof goal.id === 'string' && goal.id && goal.id.length <= 240) {
    const heading = typeof goal.objective === 'string' ? goal.objective.split(/[：。\r\n]/, 1)[0]?.trim() : ''
    return { key: 'goal:' + goal.id, title: heading?.slice(0, 60) || '团队目标' }
  }
  const event = events.findLast((e) => e.type === 'turn/start' || e.type === 'turn/end')
  const turn = (event?.data as { turn?: number })?.turn
  if (event?.type === 'turn/start' && Number.isInteger(turn))
    return { key: 'turn:' + turn, title: '第 ' + turn + ' 轮团队任务' }
}

export function assignmentMission(t: Team, sid: string, scope: AssignmentScope) {
  const existing = t.missions?.find(
    (m) => m.source?.sid === sid && m.source.key === scope.key && !m.archived && !m.accepted,
  )
  if (existing) return existing.id
  const id = addMission(t, scope.title)
  rootOf(t, id).source = { sid, key: scope.key, wid: t.members.find((m) => m.sid === sid)?.wid }
  return id
}

export function addMission(t: Team, request: string) {
  const root = {
    id: randomUUID(),
    title: request.replace(/\s+/g, ' ').trim().slice(0, 60) || '团队任务',
    request,
    created: Date.now(),
  }
  ;(t.missions ??= []).push(root)
  return root.id
}
export function rootOf(t: Team, id?: string) {
  const root = t.missions?.find((r) => r.id === id)
  if (!root) throw Error('主任务已不存在')
  return root
}
export function attach(t: Team, a: Task, mission?: string, unit?: string) {
  const root = rootOf(t, mission ?? addMission(t, a.title))
  if (root.archived || root.accepted) throw Error('请先恢复或重新打开主任务')
  a.mission = root.id
  a.unit = unit
  const size = unitsOf(t.tasks.filter((x) => x.mission === root.id)).length
  if (size > 8) root.hold = true
}
export function record(a: Task, tokens?: number) {
  if (!a.attempt) return
  const history = (a.history ??= [])
  const previous = history.find((v) => v.number === a.attempt)
  const entry = {
    deliveryVersion: a.deliveryVersion ?? previous?.deliveryVersion,
    number: a.attempt,
    run: a.run,
    sid: a.routed ?? a.sid,
    started: a.started,
    ended: previous?.ended ?? Date.now(),
    tokens: tokens ?? previous?.tokens ?? 0,
    phase: a.phase,
    note: a.note,
    result: a.result,
    proof: a.proof,
  }
  if (previous) Object.assign(previous, entry)
  else history.push(entry)
}
// Include the starting step and every transitive consumer, regardless of task order.
export function downstream(steps: Task[], start: string) {
  const consumers = new Map<string, string[]>()
  for (const step of steps)
    for (const id of step.deps) {
      if (!consumers.has(id)) consumers.set(id, [])
      consumers.get(id)!.push(step.id)
    }
  const ids = new Set([start])
  for (const id of ids) for (const child of consumers.get(id) ?? []) ids.add(child)
  return ids
}
export function control(s: State, t: Team, q: Command) {
  if (q.revision === undefined) throw Error('请刷新后确认当前任务')
  const root = rootOf(t, q.mission)
  if (q.action === 'archiveMission' || q.action === 'deleteMission') {
    const records = missionRecords(s, t, root.id)
    const reason = missionBlocker(s, t, root, q.action, records)
    if (reason) throw Error(reason)
    if (q.action === 'archiveMission') {
      if (q.flag === undefined) throw Error('请选择归档或恢复')
      root.archived = q.flag
      return
    }
    const { ids, jobs } = records
    const removed = new Set<Job>()
    for (const job of jobs) {
      // A completed multi-mission wait belongs to the surviving steps too.
      const remaining = job.refs?.filter((id) => !ids.has(id))
      if (remaining?.length) job.refs = remaining
      else removed.add(job)
    }
    t.tasks = t.tasks.filter((a) => !ids.has(a.id))
    t.missions = t.missions!.filter((r) => r.id !== root.id)
    t.messages = t.messages.filter((m) => !ids.has(m.task))
    t.waits = t.waits.filter((w) => !w.ids.some((d) => ids.has(d)))
    s.jobs = s.jobs.filter((j) => !removed.has(j))
    // normalizeDesk prunes the mission's project links and private notes in
    // this transaction. Keep numbering and incoming-message deduplication.
    return
  }
  if (root.archived) throw Error('请先恢复主任务')
  const steps = t.tasks.filter((a) => a.mission === root.id)
  const delivered = steps.length > 0 && steps.every((a) => a.phase === 'done')
  if (q.action === 'confirmScope') {
    root.hold = false
    delete root.holdReason
    return
  }
  if (q.action === 'acceptMission') {
    if (root.deliveryVersion && q.deliveryVersion !== root.deliveryVersion)
      throw Error('交付版本已更新，请查看最新结果后再验收')
    if (!delivered || root.hold || root.pending || root.followup || root.planning || root.cancelRequested)
      throw Error('请先完成全部子任务和范围确认')
    root.accepted = q.flag !== false
    if (root.accepted) root.acceptedVersion = root.deliveryVersion
    else delete root.acceptedVersion
    return
  }
  if (q.action !== 'rework') throw Error('未知操作')
  if (root.planning || root.pending || root.followup || root.cancelRequested)
    throw Error('请先处理待确认要求或等待主控完成规划')
  const selected = steps.find((a) => a.id === q.task)
  if (!selected || !['done', 'review'].includes(selected.phase)) throw Error('请先选择已交付的步骤')
  if (selected.deliveryVersion && selected.deliveryVersion !== q.deliveryVersion)
    throw Error('交付版本已更新，请核对最新结果后再退回')
  const ids = downstream(steps, selected.id)
  const affected = steps.filter((a) => ids.has(a.id))
  if (t.tasks.some((a) => a.mission !== root.id && a.deps.some((d) => ids.has(d))))
    throw Error('其他主任务依赖此结果，请先解除引用')
  if (affected.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)))
    throw Error('仍有执行中的步骤或结果未知，请先停止或核对')
  const related = (j: Job) => j.tid === t.id && (ids.has(j.task) || j.refs?.some((d) => ids.has(d)))
  if (s.jobs.some((j) => related(j) && j.phase === 'sent')) throw Error('还有关联消息正在处理')
  root.accepted = false
  delete root.acceptedVersion
  const events = (root.events ??= [])
  const version = selected.deliveryVersion ? ' · v' + selected.deliveryVersion : ''
  events.push({
    kind: 'rework',
    task: selected.id,
    version: selected.deliveryVersion,
    at: Date.now(),
    text: (selected.title + version + '\n' + (q.text || '退回修改')).slice(0, 5000),
  })
  if (events.length > 256) events.shift()
  for (const a of affected) {
    if (!['done', 'review'].includes(a.phase)) continue
    if (!a.history?.some((x) => x.number === a.attempt)) record(a)
    if (a === selected && q.text) a.description += '\n修改意见：' + q.text
    a.phase = 'ready'
    a.approved = autoApproves(t)
    a.run = a.result = a.proof = ''
    delete a.deliveryVersion
    a.note = a === selected ? '退回修改' : '依赖已变更，待复验'
  }
  for (const j of s.jobs) if (related(j) && j.phase === 'queued') j.phase = 'cancelled'
}
