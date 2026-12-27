import { z } from 'zod'
import type { Snapshot, State, Team, Task } from './schema.ts'

const id = z.string().trim().min(1).max(256)
const title = z.string().trim().min(1).max(80)
const ids = z.array(id).max(128)
const revision = z.int().nonnegative()
const project = z.strictObject({
  id,
  name: title,
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,7}$/),
  description: z.string().trim().max(600),
  workspaces: ids,
  teams: ids,
})
export const memoryScopes = { bot: '主控', team: '团队', project: '项目', mission: '需求' }
const note = z.strictObject({
  id,
  scope: z.enum(['bot', 'team', 'project', 'mission']),
  target: id,
  text: z.string().trim().min(1).max(800),
  updated: z.number(),
  expires: z.number().optional(),
  source: z.strictObject({ mid: id, code: id, version: revision, adopted: z.number() }).optional(),
})
const prerequisite = z.strictObject({ mid: id, summary: z.string().trim().max(300) })
export const projectsSchema = z.strictObject({
  items: project.array().max(128),
  notes: note.array(),
  links: z.array(z.strictObject({ mid: id, after: prerequisite.array().min(1).max(8) })),
})
export type Project = z.infer<typeof project>
export type ProjectNote = z.infer<typeof note>
export type Prerequisite = z.infer<typeof prerequisite>

export const projectAction = z.discriminatedUnion('action', [
  project.extend({ action: z.literal('project'), revision, id: id.optional() }),
  z.strictObject({ action: z.literal('removeProject'), revision, id }),
  z.strictObject({
    action: z.literal('organize'),
    revision,
    mid: id,
    project: id.optional(),
    after: prerequisite.array().max(8),
  }),
  z.strictObject({
    action: z.literal('adopt'),
    revision,
    scope: note.shape.scope,
    target: id,
    mid: id,
    version: revision,
    text: note.shape.text,
    days: z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90)]),
  }),
  z.strictObject({ action: z.literal('undoAdoption'), id, revision, adopted: z.number() }),
  z.strictObject({
    action: z.literal('recipe'),
    revision,
    mid: id,
    version: revision,
    name: title,
    outcome: z.string().trim().min(1).max(240),
  }),
  note
    .omit({ updated: true, expires: true, source: true })
    .extend({ action: z.literal('note'), revision, id: id.optional() }),
  z.strictObject({ action: z.literal('forgetNote'), revision, id }),
  z.strictObject({ action: z.literal('starter'), revision, key: z.enum(['review', 'release', 'research']) }),
])
export type ProjectAction = z.infer<typeof projectAction>

// A project groups work. Only a team's explicit default affects new requests.
// Workspace associations don't auto-subscribe a team or grant file access.
export function projectPrefix(s: State, t: Team) {
  return s.projects?.items.find((p) => p.teams.includes(t.id))?.prefix
}

export function dependencyUsers(s: State, mid: string) {
  return (
    s.projects?.links.filter((edge) => edge.after.some((dep) => dep.mid === mid)).map((edge) => edge.mid) ??
    []
  )
}

export function blockedBy(s: State, mid?: string): string {
  if (!mid) return ''
  const edge = s.projects?.links.find((link) => link.mid === mid)
  if (!edge) return ''
  let waiting = ''
  for (const dep of edge.after) {
    const team = s.teams.find((t) => t.missions?.some((m) => m.id === dep.mid))
    const root = team?.missions?.find((m) => m.id === dep.mid)
    if (!team || !root) return '前置需求已移除，需核对依赖'
    if (root.accepted) continue
    const name = root.code || root.title
    if (
      root.dismissed ||
      team.tasks.some(
        (step) => step.mission === root.id && ['cancelled', 'unknown', 'failed'].includes(step.phase),
      )
    )
      return '前置需求需处理 · ' + name
    waiting ||= '等待验收 · ' + name
  }
  return waiting
}

export function waitingForOwner(root: NonNullable<Team['missions']>[number], steps: Task[]) {
  if (root.accepted || root.archived || root.dismissed) return false
  return (
    !!root.hold ||
    !!root.cancelRequested ||
    (!!root.pending && !root.draft && !root.planning) ||
    (!!steps.length && steps.every((a) => a.phase === 'done')) ||
    steps.some(
      (a) =>
        a.phase === 'waiting' ||
        (a.phase === 'review' && a.review !== 'agent') ||
        (['ready', 'blocked'].includes(a.phase) && (!a.approved || !!a.vacancy)),
    )
  )
}

// Cohorts use creation time, not the time at which a user opens this panel.
// Only recorded attempts count. Missing usage or timestamps aren't estimates.
export function usageOf(s: State, tid?: string, mid?: string, since = 0, now = Date.now()) {
  let total = 0,
    accepted = 0,
    attempts = 0,
    failed = 0,
    tokens = 0,
    waitingMs = 0,
    elapsedMs = 0,
    measured = 0
  for (const team of s.teams) {
    if (tid && team.id !== tid) continue
    const included = new Set<string>()
    for (const m of team.missions ?? []) {
      if ((mid && mid !== m.id) || m.created < since) continue
      included.add(m.id)
      total++
      waitingMs += (m.waitedMs ?? 0) + (m.waitingAt === undefined ? 0 : Math.max(0, now - m.waitingAt))
      if (m.accepted) {
        accepted++
        if (m.acceptedAt !== undefined && m.acceptedAt >= m.created) {
          measured++
          elapsedMs += m.acceptedAt - m.created
        }
      }
    }
    for (const step of team.tasks) {
      if (!step.mission || !included.has(step.mission)) continue
      for (const a of step.history ?? []) {
        attempts++
        tokens += a.tokens
        if (a.phase === 'failed') failed++
      }
    }
  }
  return {
    total,
    accepted,
    attempts,
    failed,
    tokens,
    waitingMs,
    averageMs: measured ? elapsedMs / measured : undefined,
  }
}

// Keep creation explicit. Starters create only a reusable role definition,
// never a provider, a runtime permission grant, or a live conversation.
export const starters = {
  review: {
    name: '开发与复核',
    example: '修复并发下的重复提交',
    outcome: '变更和独立复核结论',
    roles: ['主控', '开发', '复核'],
  },
  release: {
    name: '发布准备',
    example: '检查这个版本能否发布',
    outcome: '风险清单和回滚建议',
    roles: ['主控', '测试', '发布评估'],
  },
  research: {
    name: '方案调研',
    example: '比较两种技术方案',
    outcome: '证据和选型建议',
    roles: ['主控', '调研'],
  },
}
export function templateStatus(
  view: Snapshot,
  template: State['templates'][number],
  wid: string,
  slots: string[],
) {
  if (!wid || !view.workspaces.some((w) => w.id === wid)) return '选择工作区'
  if (!template.roles[template.leader] || template.roles[template.leader]?.level !== 'manage')
    return '请从有管理权限的主控重新保存模板'
  if (template.roles.length > Math.min(view.data.limits.members, 12)) return '超过新团队成员上限'
  const available = view.sessions.filter((r) => r.wid === wid && !r.archived && !r.child)
  if (available.length < template.roles.length)
    return '此工作区还缺 ' + (template.roles.length - available.length) + ' 个主会话'
  if (slots.length !== template.roles.length || slots.some((x) => !x)) return '为每个角色选择会话'
  if (slots.length !== new Set(slots).size) return '同一会话不能绑定多个角色'
  for (const sid of slots) {
    const row = available.find((r) => r.id === sid)
    if (!row) return '会话不可用，请重新选择'
    if (row.unavailable) return row.unavailable
    if (
      row.running ||
      row.pending ||
      view.data.paused.includes(sid) ||
      view.data.workflows?.holds.some((h) => h.sid === sid)
    )
      return '会话忙碌或已暂缓，请重新选择'
  }
  return ''
}

type Request = NonNullable<Team['missions']>[number]
export function isEligibleSource(
  t: Team,
  m: Request,
  scope: ProjectNote['scope'],
  target: string,
  version: number,
) {
  if (
    !m.accepted ||
    !m.code ||
    m.external ||
    m.dismissed ||
    m.pending ||
    m.planning ||
    m.cancelRequested ||
    m.followup ||
    version !== (m.deliveryVersion ?? 0) ||
    (m.acceptedVersion !== undefined && m.acceptedVersion !== version)
  )
    return false
  return scope === 'mission' ? m.id === target : scope === 'project' ? m.project === target : t.id === target
}

// Suggestions never inspect a transcript or generated file. Only the owner can
// promote an accepted brief, after editing the exact text and choosing a scope.
export function suggestedDecisions(s: State, scope: ProjectNote['scope'], target: string) {
  return s.teams
    .flatMap((t) =>
      (t.missions ?? []).flatMap((m) => {
        const version = m.deliveryVersion ?? 0
        if (!isEligibleSource(t, m, scope, target, version)) return []
        if (s.projects?.notes.some((n) => n.scope === scope && n.target === target && n.source?.mid === m.id))
          return []
        const rule = m.request
          .split(/[。\n]/)
          .map((v) => v.trim())
          .find((v) => /^(?:约定|规范|保留|统一|必须|始终|以后|禁止|优先|验收)/.test(v))
        const text = rule || t.tasks.find((a) => a.mission === m.id && a.phase === 'done' && a.expect)?.expect
        if (!text || text.length > 800 || looksSensitive(text)) return []
        return [{ mid: m.id, at: m.acceptedAt ?? m.created, version, code: m.code!, text }]
      }),
    )
    .sort((a, b) => b.at - a.at)
}

export const looksSensitive = (v: string) =>
  /(?:sk-[\w-]{10,}|bearer\s+\S+|(?:password|api[_-]?key|secret|token|密码|密钥)\s*[=:：]\s*\S+|BEGIN .{0,32}PRIVATE KEY)/i.test(
    v,
  )

export function usageBreakdown(s: State, tid?: string, mid?: string, since = 0) {
  let plans = 0,
    planTokens = 0,
    first = 0,
    rework = 0,
    reworked = 0,
    unknown = 0
  for (const t of s.teams) {
    if (tid && tid !== t.id) continue
    const ids = new Set<string>()
    for (const m of t.missions ?? []) {
      if ((mid && m.id !== mid) || m.created < since) continue
      ids.add(m.id)
      plans += m.planningCount ?? 0
      planTokens += m.planningTokens ?? 0
      if (m.planningCount && !m.planningTokens) unknown += m.planningCount
    }
    for (const a of t.tasks)
      if (a.mission && ids.has(a.mission)) {
        for (const h of a.history ?? []) {
          if (!h.tokens) unknown++
          if (h.number > 1) {
            rework += h.tokens
            reworked++
          } else first += h.tokens
        }
      }
  }
  return { plans, planTokens, first, rework, reworked, unknown }
}
