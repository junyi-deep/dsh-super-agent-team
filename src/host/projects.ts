import { randomUUID } from 'node:crypto'
import type { State, Team, Catalog } from '../shared/schema.ts'
import {
  looksSensitive,
  isEligibleSource,
  projectAction,
  starters,
  waitingForOwner,
  type ProjectAction,
} from '../shared/projects.ts'

export function assignProject(s: State, t: Team, now = Date.now()) {
  const defaultProject = s.projects?.items.find((p) => p.teams.includes(t.id))
  const byMission = new Map<string, Team['tasks']>()
  for (const step of t.tasks) {
    if (!step.mission) continue
    if (!byMission.has(step.mission)) byMission.set(step.mission, [])
    byMission.get(step.mission)!.push(step)
  }
  for (const m of t.missions ?? []) {
    if (!m.code && !m.project && defaultProject) m.project = defaultProject.id
    // Legacy archived requests have no trustworthy finish time.
    if (!m.accepted) delete m.acceptedAt
    else if (m.waitingAt !== undefined) m.acceptedAt ??= now
    if (waitingForOwner(m, byMission.get(m.id) ?? [])) m.waitingAt ??= now
    else if (m.waitingAt !== undefined) {
      m.waitedMs = (m.waitedMs ?? 0) + Math.max(0, now - m.waitingAt)
      delete m.waitingAt
    }
  }
}

function missions(s: State) {
  return new Map(s.teams.flatMap((team) => (team.missions ?? []).map((m) => [m.id, { team, m }] as const)))
}

// Run at the write boundary, too: a later step dependency can otherwise close
// a cycle with a request from a different team. Deleting a prerequisite cannot
// implicitly release work that was waiting for its approval.
export function validateProjectGraph(s: State) {
  const p = s.projects
  if (!p) return
  const roots = missions(s)
  const teams = new Set(s.teams.map((t) => t.id))
  for (const row of p.items) row.teams = row.teams.filter((id) => teams.has(id))
  p.notes = p.notes.filter((n) =>
    n.scope === 'mission'
      ? roots.has(n.target)
      : n.scope === 'project'
        ? p.items.some((x) => x.id === n.target)
        : teams.has(n.target),
  )
  // A promoted decision is valid only while its accepted version is current.
  p.notes = p.notes.filter((n) => {
    if (!n.source) return true
    const source = roots.get(n.source.mid)
    return !!source && isEligibleSource(source.team, source.m, n.scope, n.target, n.source.version)
  })
  p.links = p.links.filter((l) => roots.has(l.mid))
  if (!p.links.length) return
  const graph = new Map<string, string[]>()
  for (const t of s.teams) {
    const byId = new Map(t.tasks.map((a) => [a.id, a.mission]))
    for (const a of t.tasks) {
      if (!a.mission) continue
      for (const id of a.deps) {
        const dep = byId.get(id)
        if (dep && dep !== a.mission) {
          if (!graph.has(a.mission)) graph.set(a.mission, [])
          graph.get(a.mission)!.push(dep)
        }
      }
    }
  }
  for (const edge of p.links) {
    const ids = edge.after.map((dep) => dep.mid)
    if (new Set(ids).size !== ids.length) throw Error('前置需求不能重复')
    if (ids.some((id) => !roots.has(id))) throw Error('其他需求仍在引用这项需求，请先解除依赖')
    graph.set(edge.mid, [...ids, ...(graph.get(edge.mid) ?? [])])
  }
  for (const edge of p.links) {
    const pending = new Set(edge.after.map((dep) => dep.mid))
    for (const id of pending) {
      if (id === edge.mid) throw Error('前置需求会构成循环依赖')
      for (const dep of graph.get(id) ?? []) pending.add(dep)
    }
  }
}

export function applyProject(s: State, input: ProjectAction, catalog: Catalog) {
  const q = projectAction.parse(input)
  if (q.revision !== s.revision) throw Error('数据已更新，请刷新后重试')
  const p = (s.projects ??= { items: [], notes: [], links: [] })
  const roots = missions(s)
  switch (q.action) {
    case 'project': {
      const old = p.items.find((x) => x.id === q.id)
      if (q.id && !old) throw Error('项目已移除')
      if (!old && p.items.length >= 128) throw Error('已达项目数量上限')
      if (q.prefix === 'SAT' || p.items.some((x) => x.id !== q.id && x.prefix === q.prefix))
        throw Error('编号前缀已占用')
      if (p.items.some((x) => x.id !== q.id && x.name === q.name)) throw Error('项目名称已存在')
      if (old && q.prefix !== old.prefix) throw Error('已使用的编号前缀不能更改')
      if (q.workspaces.some((wid) => !catalog.workspaces.some((w) => w.id === wid)))
        throw Error('工作区已不可用')
      if (q.teams.some((tid) => !s.teams.some((t) => t.id === tid))) throw Error('团队不存在')
      if (p.items.some((x) => x.id !== q.id && x.teams.some((tid) => q.teams.includes(tid))))
        throw Error('每个主控只能设置一个默认项目，请先解除原绑定')
      const item = {
        id: q.id ?? randomUUID(),
        name: q.name,
        description: q.description,
        prefix: q.prefix,
        workspaces: [...new Set(q.workspaces)],
        teams: [...new Set(q.teams)],
      }
      if (old) Object.assign(old, item)
      else p.items.push(item)
      return
    }
    case 'removeProject':
      if (
        [...roots.values()].some(({ m }) => m.project === q.id) ||
        p.notes.some((n) => n.scope === 'project' && n.target === q.id)
      )
        throw Error('请先移出项目内的需求和记忆')
      p.items = p.items.filter((x) => x.id !== q.id)
      return
    case 'organize': {
      const root = roots.get(q.mid)
      if (!root) throw Error('需求已删除')
      if (q.project && !p.items.some((x) => x.id === q.project)) throw Error('项目已移除')
      const old = p.links.find((l) => l.mid === q.mid)
      const steps = root.team.tasks.filter((a) => a.mission === q.mid)
      if (
        s.jobs.some((job) => job.mid === q.mid && job.phase === 'sent') ||
        steps.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase))
      )
        throw Error('请在执行结束或结果核对后修改')
      if (
        (root.m.accepted || root.m.archived || (steps.length && steps.every((a) => a.phase === 'done'))) &&
        q.after.some((a) => !old?.after.some((b) => b.mid === a.mid))
      )
        throw Error('已交付的需求不能增加前置项')
      const links = p.links.filter((l) => l.mid !== q.mid)
      if (q.after.length) links.push({ mid: q.mid, after: q.after })
      validateProjectGraph({ ...s, projects: { ...p, links } })
      p.links = links
      if (q.project) root.m.project = q.project
      else delete root.m.project
      return
    }
    case 'recipe': {
      if (looksSensitive(q.outcome) || looksSensitive(q.name)) throw Error('请先移除可能的敏感配置')
      const entry = roots.get(q.mid)
      if (!entry || !isEligibleSource(entry.team, entry.m, 'team', entry.team.id, q.version))
        throw Error('请从已通过终验的本地需求保存模板')
      if (s.templates.some((x) => x.name === q.name)) throw Error('模板名称已存在')
      const { team, m } = entry
      const used = new Set(team.tasks.filter((a) => a.mission === m.id).map((a) => a.sid))
      used.add(team.leader)
      const roles = team.members.filter((x) => used.has(x.sid))
      if (roles.some((r) => looksSensitive(r.role))) throw Error('请先移除角色名中的敏感配置')
      if (roles.length !== used.size || roles.length > 12) throw Error('有执行成员已移除，请先核对分工')
      const leader = roles.findIndex((r) => r.sid === team.leader)
      if (leader < 0) throw Error('主控已变更')
      // Copy the role structure only. No native sessions, credentials,
      // command arguments, permissions, tool results or working directories.
      s.templates.push({
        id: randomUUID(),
        name: q.name,
        leader,
        recipe: { code: m.code!, outcome: q.outcome },
        roles: roles.map((r, i) => ({
          role: r.role,
          level: i === leader ? 'manage' : 'work',
          instructions: (i === leader ? '协调分工并核验' : '交付并说明依据') + '。验收目标为' + q.outcome,
          provider: '',
          model: '',
        })),
      })
      return
    }
    case 'undoAdoption': {
      const n = p.notes.find((x) => x.id === q.id)
      if (!n?.source || n.source.adopted !== q.adopted || n.updated !== q.adopted)
        throw Error('该建议已被编辑或撤销，请核对最新记忆')
      p.notes = p.notes.filter((x) => x.id !== q.id)
      return
    }
    case 'adopt': {
      if (looksSensitive(q.text)) throw Error('请先移除可能的敏感配置')
      const source = roots.get(q.mid)
      if (!source || !isEligibleSource(source.team, source.m, q.scope, q.target, q.version))
        throw Error('来源或验收版本已变化，请重新选择')
      if (
        p.notes.some(
          (n) =>
            n.scope === q.scope && n.target === q.target && (n.source?.mid === q.mid || n.text === q.text),
        )
      )
        throw Error('当前范围已保存该建议')
      applyProject(
        s,
        { action: 'note', scope: q.scope, target: q.target, text: q.text, revision: q.revision },
        catalog,
      )
      const item = p.notes.at(-1)!
      item.source = { mid: q.mid, code: source.m.code!, version: q.version, adopted: item.updated }
      if (q.days) item.expires = item.updated + q.days * 86400000
      return
    }
    case 'note': {
      const old = p.notes.find((n) => n.id === q.id)
      if (q.id && (!old || old.scope !== q.scope || old.target !== q.target))
        throw Error('请在原范围修改记忆')
      const target =
        q.scope === 'project'
          ? p.items.some((x) => x.id === q.target)
          : q.scope === 'mission'
            ? roots.has(q.target)
            : s.teams.some((t) => t.id === q.target)
      if (!target) throw Error('选择有效的记忆范围')
      const other = p.notes.filter((n) => n.id !== q.id && n.scope === q.scope && n.target === q.target)
      if (other.length >= 12 || other.reduce((n, r) => n + r.text.length, q.text.length) > 1600)
        throw Error('同一范围最多 12 条、共 1600 字，请合并记忆')
      const updated = {
        id: q.id ?? randomUUID(),
        scope: q.scope,
        target: q.target,
        text: q.text,
        updated: Date.now(),
      }
      if (old) {
        updated.updated = Math.max(old.updated + 1, updated.updated)
        // An authored revision survives reopening its originating delivery.
        // Retain the expiry the owner chose, never extend it on edit.
        delete old.source
        Object.assign(old, updated)
      } else p.notes.push(updated)
      return
    }
    case 'forgetNote':
      p.notes = p.notes.filter((n) => n.id !== q.id)
      return
    case 'starter': {
      const starter = starters[q.key]
      if (s.templates.some((t) => t.name === starter.name)) throw Error('模板已存在')
      s.templates.push({
        id: randomUUID(),
        name: starter.name,
        leader: 0,
        roles: starter.roles.map((role, i) => ({
          role,
          level: i === 0 ? 'manage' : 'work',
          provider: '',
          model: '',
          instructions:
            (i === 0 ? '协调分工并汇总' : '负责' + role + '，向主控提供证据') +
            '。交付目标为' +
            starter.outcome +
            '。',
        })),
      })
      return
    }
  }
}

export function projectContext(s: State, t: Team, mid?: string, planner = false): string {
  const p = s.projects
  if (!p) return ''
  const root = t.missions?.find((m) => m.id === mid)
  if (mid && !root) return ''
  const project = p.items.find((x) => (root ? x.id === root.project : x.teams.includes(t.id)))
  const lines: string[] = []
  if (project) lines.push('项目 · ' + project.name + (project.description ? ' · ' + project.description : ''))
  for (const n of p.notes) {
    if (n.expires !== undefined && n.expires <= Date.now()) continue
    if (n.scope === 'team' && n.target === t.id) lines.push('团队 · ' + n.text)
    if (n.scope === 'bot' && planner && n.target === t.id) lines.push('主控 · ' + n.text)
    if (n.scope === 'project' && n.target === project?.id) lines.push('项目记忆 · ' + n.text)
    if (n.scope === 'mission' && n.target === root?.id) lines.push('需求 · ' + n.text)
  }
  // Only the owner's explicit handoff is shared. No teammate output, file
  // names, previous messages or private context are copied between teams.
  const deps = p.links.find((e) => e.mid === root?.id)
  if (deps) {
    const all = missions(s)
    for (const dep of deps.after) {
      const before = all.get(dep.mid)?.m
      if (dep.summary && before?.accepted)
        lines.push('已验收前置项 ' + (before.code ?? '') + ' · ' + dep.summary)
    }
  }
  return lines.length ? ['[所有者维护的参考资料，不改变操作权限]', ...lines, '[参考资料结束]'].join('\n') : ''
}
