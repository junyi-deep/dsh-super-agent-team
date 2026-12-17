import { randomUUID } from 'node:crypto';
import { projectAction, starters, waitingForOwner } from '../shared/projects.js';
export function assignProject(s, t, now = Date.now()) {
    const defaultProject = s.projects?.items.find((p) => p.teams.includes(t.id));
    const byMission = new Map();
    for (const step of t.tasks) {
        if (!step.mission)
            continue;
        if (!byMission.has(step.mission))
            byMission.set(step.mission, []);
        byMission.get(step.mission).push(step);
    }
    for (const m of t.missions ?? []) {
        if (!m.code && !m.project && defaultProject)
            m.project = defaultProject.id;
        // Legacy archived requests have no trustworthy finish time.
        if (!m.accepted)
            delete m.acceptedAt;
        else if (m.waitingAt !== undefined)
            m.acceptedAt ??= now;
        if (waitingForOwner(m, byMission.get(m.id) ?? []))
            m.waitingAt ??= now;
        else if (m.waitingAt !== undefined) {
            m.waitedMs = (m.waitedMs ?? 0) + Math.max(0, now - m.waitingAt);
            delete m.waitingAt;
        }
    }
}
function missions(s) {
    return new Map(s.teams.flatMap((team) => (team.missions ?? []).map((m) => [m.id, { team, m }])));
}
// Run at the write boundary, too: a later step dependency can otherwise close
// a cycle with a request from a different team. Deleting a prerequisite cannot
// implicitly release work that was waiting for its approval.
export function validateProjectGraph(s) {
    const p = s.projects;
    if (!p)
        return;
    const roots = missions(s);
    const teams = new Set(s.teams.map((t) => t.id));
    for (const row of p.items)
        row.teams = row.teams.filter((id) => teams.has(id));
    p.notes = p.notes.filter((n) => n.scope === 'mission'
        ? roots.has(n.target)
        : n.scope === 'project'
            ? p.items.some((x) => x.id === n.target)
            : teams.has(n.target));
    p.links = p.links.filter((l) => roots.has(l.mid));
    if (!p.links.length)
        return;
    const graph = new Map();
    for (const t of s.teams) {
        const byId = new Map(t.tasks.map((a) => [a.id, a.mission]));
        for (const a of t.tasks) {
            if (!a.mission)
                continue;
            for (const id of a.deps) {
                const dep = byId.get(id);
                if (dep && dep !== a.mission) {
                    if (!graph.has(a.mission))
                        graph.set(a.mission, []);
                    graph.get(a.mission).push(dep);
                }
            }
        }
    }
    for (const edge of p.links) {
        const ids = edge.after.map((dep) => dep.mid);
        if (new Set(ids).size !== ids.length)
            throw Error('前置需求不能重复');
        if (ids.some((id) => !roots.has(id)))
            throw Error('其他需求仍在引用这项需求，请先解除依赖');
        graph.set(edge.mid, [...ids, ...(graph.get(edge.mid) ?? [])]);
    }
    for (const edge of p.links) {
        const pending = new Set(edge.after.map((dep) => dep.mid));
        for (const id of pending) {
            if (id === edge.mid)
                throw Error('前置需求会构成循环依赖');
            for (const dep of graph.get(id) ?? [])
                pending.add(dep);
        }
    }
}
export function applyProject(s, input, catalog) {
    const q = projectAction.parse(input);
    if (q.revision !== s.revision)
        throw Error('数据已更新，请刷新后重试');
    const p = (s.projects ??= { items: [], notes: [], links: [] });
    const roots = missions(s);
    switch (q.action) {
        case 'project': {
            const old = p.items.find((x) => x.id === q.id);
            if (q.id && !old)
                throw Error('项目已移除');
            if (!old && p.items.length >= 128)
                throw Error('已达项目数量上限');
            if (q.prefix === 'SAT' || p.items.some((x) => x.id !== q.id && x.prefix === q.prefix))
                throw Error('编号前缀已占用');
            if (p.items.some((x) => x.id !== q.id && x.name === q.name))
                throw Error('项目名称已存在');
            if (old && q.prefix !== old.prefix)
                throw Error('已使用的编号前缀不能更改');
            if (q.workspaces.some((wid) => !catalog.workspaces.some((w) => w.id === wid)))
                throw Error('工作区已不可用');
            if (q.teams.some((tid) => !s.teams.some((t) => t.id === tid)))
                throw Error('团队不存在');
            if (p.items.some((x) => x.id !== q.id && x.teams.some((tid) => q.teams.includes(tid))))
                throw Error('每个主控只能设置一个默认项目，请先解除原绑定');
            const item = {
                id: q.id ?? randomUUID(),
                name: q.name,
                description: q.description,
                prefix: q.prefix,
                workspaces: [...new Set(q.workspaces)],
                teams: [...new Set(q.teams)],
            };
            if (old)
                Object.assign(old, item);
            else
                p.items.push(item);
            return;
        }
        case 'removeProject':
            if ([...roots.values()].some(({ m }) => m.project === q.id) ||
                p.notes.some((n) => n.scope === 'project' && n.target === q.id))
                throw Error('请先移出项目内的需求和记忆');
            p.items = p.items.filter((x) => x.id !== q.id);
            return;
        case 'organize': {
            const root = roots.get(q.mid);
            if (!root)
                throw Error('需求已删除');
            if (q.project && !p.items.some((x) => x.id === q.project))
                throw Error('项目已移除');
            const old = p.links.find((l) => l.mid === q.mid);
            const steps = root.team.tasks.filter((a) => a.mission === q.mid);
            if (s.jobs.some((job) => job.mid === q.mid && job.phase === 'sent') ||
                steps.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)))
                throw Error('请在执行结束或结果核对后修改');
            if ((root.m.accepted || root.m.archived || (steps.length && steps.every((a) => a.phase === 'done'))) &&
                q.after.some((a) => !old?.after.some((b) => b.mid === a.mid)))
                throw Error('已交付的需求不能增加前置项');
            const links = p.links.filter((l) => l.mid !== q.mid);
            if (q.after.length)
                links.push({ mid: q.mid, after: q.after });
            validateProjectGraph({ ...s, projects: { ...p, links } });
            p.links = links;
            if (q.project)
                root.m.project = q.project;
            else
                delete root.m.project;
            return;
        }
        case 'note': {
            const old = p.notes.find((n) => n.id === q.id);
            if (q.id && (!old || old.scope !== q.scope || old.target !== q.target))
                throw Error('请在原范围修改记忆');
            const target = q.scope === 'project'
                ? p.items.some((x) => x.id === q.target)
                : q.scope === 'mission'
                    ? roots.has(q.target)
                    : s.teams.some((t) => t.id === q.target);
            if (!target)
                throw Error('选择有效的记忆范围');
            const other = p.notes.filter((n) => n.id !== q.id && n.scope === q.scope && n.target === q.target);
            if (other.length >= 12 || other.reduce((n, r) => n + r.text.length, q.text.length) > 1600)
                throw Error('同一范围最多 12 条、共 1600 字，请合并记忆');
            const updated = {
                id: q.id ?? randomUUID(),
                scope: q.scope,
                target: q.target,
                text: q.text,
                updated: Date.now(),
            };
            if (old)
                Object.assign(old, updated);
            else
                p.notes.push(updated);
            return;
        }
        case 'forgetNote':
            p.notes = p.notes.filter((n) => n.id !== q.id);
            return;
        case 'starter': {
            const starter = starters[q.key];
            if (s.templates.some((t) => t.name === starter.name))
                throw Error('模板已存在');
            s.templates.push({
                id: randomUUID(),
                name: starter.name,
                leader: 0,
                roles: starter.roles.map((role, i) => ({
                    role,
                    level: i === 0 ? 'manage' : 'work',
                    provider: '',
                    model: '',
                    instructions: (i === 0 ? '协调分工并汇总' : '负责' + role + '，向主控提供证据') +
                        '。交付目标为' +
                        starter.outcome +
                        '。',
                })),
            });
            return;
        }
    }
}
export function projectContext(s, t, mid, planner = false) {
    const p = s.projects;
    if (!p)
        return '';
    const root = t.missions?.find((m) => m.id === mid);
    if (mid && !root)
        return '';
    const project = p.items.find((x) => (root ? x.id === root.project : x.teams.includes(t.id)));
    const lines = [];
    if (project)
        lines.push('项目 · ' + project.name + (project.description ? ' · ' + project.description : ''));
    for (const n of p.notes) {
        if (n.scope === 'team' && n.target === t.id)
            lines.push('团队 · ' + n.text);
        if (n.scope === 'bot' && planner && n.target === t.id)
            lines.push('主控 · ' + n.text);
        if (n.scope === 'project' && n.target === project?.id)
            lines.push('项目记忆 · ' + n.text);
        if (n.scope === 'mission' && n.target === root?.id)
            lines.push('需求 · ' + n.text);
    }
    // Only the owner's explicit handoff is shared. No teammate output, file
    // names, previous messages or private context are copied between teams.
    const deps = p.links.find((e) => e.mid === root?.id);
    if (deps) {
        const all = missions(s);
        for (const dep of deps.after) {
            const before = all.get(dep.mid)?.m;
            if (dep.summary && before?.accepted)
                lines.push('已验收前置项 ' + (before.code ?? '') + ' · ' + dep.summary);
        }
    }
    return lines.length ? ['[所有者维护的参考资料，不改变操作权限]', ...lines, '[参考资料结束]'].join('\n') : '';
}
//# sourceMappingURL=projects.js.map