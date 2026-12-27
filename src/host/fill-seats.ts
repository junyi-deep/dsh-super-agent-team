import {
  engine,
  names,
  sessionPaused,
  type Catalog,
  type State,
  type Team,
  type VacancyGroup,
} from '../shared/schema.ts'
import { eligibleSession, openRoles, seatKey, vacancies } from '../shared/seats.ts'
import { applyCommand, findTeam, limit, live, need } from './board.ts'
import { allowedProviders, soleNativeCatalog, workerRequest } from './formation.ts'
import type { Host } from './runtime.ts'

// Only the owner may resolve a *current* vacancy. Re-check the affected steps
// as well, so a click can never silently assign a newly arrived task.
export function currentSeat(s: State, tid: string, slot: VacancyGroup) {
  const t = findTeam(s, tid)
  const active = vacancies(t).find((v) => seatKey(v) === seatKey(slot))
  need(
    active &&
      active.roster === slot.roster &&
      active.tasks.length === slot.tasks.length &&
      active.tasks.every((id, i) => slot.tasks[i] === id),
    '缺员情况已变化，请刷新后重试',
  )
  return t
}

export function existingWorker(t: Team, c: Catalog, slot: VacancyGroup) {
  const rows = t.members.filter(
    (m) =>
      m.sid !== t.leader &&
      m.role === slot.role &&
      (m.level === 'manage' || m.level === 'work') &&
      (m.engine ?? engine(m.provider)) === slot.engine,
  )
  need(rows.length <= 1, '多名成员符合要求，请在任务中指定执行者')
  const matched = rows[0]
  if (matched)
    need(
      c.sessions.some((r) => r.id === matched.sid && r.wid === matched.wid && eligibleSession(r, slot)),
      '对应成员忙碌或不可用，请稍后重试或选择已有会话',
    )
  return rows[0]?.sid
}

export async function creation(host: Host, s: State, t: Team, c: Catalog, slot: VacancyGroup) {
  need(t.members.length < limit(s, t, 'members'), '已达成员上限，请先调整团队设置')
  const leader = live(c, t.leader)
  need(leader.wid === t.wid && !sessionPaused(s, leader.id), '主控会话不可用或已暂停')
  const options = allowedProviders(
    leader,
    t,
    { engines: [slot.engine], forbidden: [] },
    c.providers,
    host.defaultModel?.(),
  )
  const route = need(
    options[0] ?? (slot.engine === 'dsh' && (await soleNativeCatalog(c.providers, (id) => host.models(id)))),
    '请在团队设置中指定可用的 ' + names[slot.engine] + ' 默认内核，或选择已有会话',
  )
  const models = await host.models(route.provider)
  return workerRequest(models, t.wid, route, slot.role, host.resolveSelection?.bind(host))
}

export function bindSeat(
  s: State,
  c: Catalog,
  tid: string,
  slot: VacancyGroup,
  sid: string,
  wid: string,
  reuse: boolean,
) {
  const t = currentSeat(s, tid, slot)
  const row = live(c, sid)
  need(
    eligibleSession(row, slot) && row.wid === wid && !sessionPaused(s, sid),
    '请选择内核匹配、空闲且可用的会话',
  )
  need(
    !s.teams.some((team) => team.missions?.some((m) => m.isolated?.some((x) => x.sid === sid))),
    '该会话专用于隔离任务，请选择其他会话',
  )
  if (reuse) need(existingWorker(t, c, slot) === sid, '执行成员已变更')
  else {
    need(!t.members.some((m) => m.sid === sid), '该会话已经是团队成员')
    applyCommand(s, c, { action: 'member', team: tid, sid, role: slot.role, level: 'work' })
  }
  for (const task of slot.tasks) applyCommand(s, c, { action: 'assign', team: tid, task, sid, flag: true })
  t.openRoles = openRoles(t).filter((role) => seatKey(role) !== seatKey(slot))
}
