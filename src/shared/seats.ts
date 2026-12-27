import { engine, seat, type Team, type VacancyGroup, type Task, type Row } from './schema.ts'

type Seat = NonNullable<Task['vacancy']>
export const seatKey = (s: Seat) => s.engine + ':' + s.role

// Old setup-only runs saved their missing roles only in the owner's receipt.
// Never parse transcripts, task messages, model output or arbitrary "待补齐" text.
function legacyRoles(t: Team): Seat[] {
  if (!t.chatAt) return []
  const receipt = t.messages.findLast(
    (m) => m.at === t.chatAt && m.from === 'system' && m.to === 'user' && !m.task,
  )
  const list = receipt?.text.match(/^现有 \d+ 名成员，本轮未派发任务。待补齐 (.+?)。/)?.[1]
  return (
    list?.split('、').flatMap((value) => {
      const i = value.indexOf(':')
      const role = seat.safeParse({ engine: value.slice(0, i), role: value.slice(i + 1) })
      return i > 0 && role.success ? [role.data] : []
    }) ?? []
  )
}

export function openRoles(t: Team) {
  const bound = new Set(
    t.members
      .filter((m) => m.sid !== t.leader && ['work', 'manage'].includes(m.level))
      .map((m) => seatKey({ role: m.role, engine: m.engine ?? engine(m.provider) })),
  )
  return (t.openRoles ?? legacyRoles(t)).filter((v) => !bound.has(seatKey(v)))
}

export function actionableTask(t: Team, task: Task) {
  return (
    !!task.vacancy &&
    !task.sid &&
    ['ready', 'blocked'].includes(task.phase) &&
    !t.missions?.some(
      (m) => m.id === task.mission && (m.archived || m.accepted || m.dismissed || m.cancelRequested),
    )
  )
}

export function vacancies(t: Team): VacancyGroup[] {
  const groups = new Map<string, VacancyGroup>()
  for (const role of openRoles(t)) groups.set(seatKey(role), { ...role, roster: t.chatAt ?? 0, tasks: [] })
  for (const a of t.tasks) {
    if (!a.vacancy || !actionableTask(t, a)) continue
    const key = seatKey(a.vacancy)
    const group = groups.get(key) ?? { ...a.vacancy, tasks: [] }
    group.tasks.push(a.id)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function eligibleSession(row: Row, target: Seat) {
  return (
    !row.child &&
    !row.archived &&
    !!row.wid &&
    !row.unavailable &&
    !row.running &&
    !row.pending &&
    !!row.provider &&
    (row.engine ?? engine(row.provider)) === target.engine
  )
}
