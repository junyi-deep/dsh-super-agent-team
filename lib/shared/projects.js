import { z } from 'zod';
const id = z.string().trim().min(1).max(256);
const title = z.string().trim().min(1).max(80);
const ids = z.array(id).max(128);
const revision = z.int().nonnegative();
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
});
export const memoryScopes = { bot: '主控', team: '团队', project: '项目', mission: '需求' };
const note = z.strictObject({
    id,
    scope: z.enum(['bot', 'team', 'project', 'mission']),
    target: id,
    text: z.string().trim().min(1).max(800),
    updated: z.number(),
});
const prerequisite = z.strictObject({ mid: id, summary: z.string().trim().max(300) });
export const projectsSchema = z.strictObject({
    items: project.array().max(128),
    notes: note.array(),
    links: z.array(z.strictObject({ mid: id, after: prerequisite.array().min(1).max(8) })),
});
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
    note.omit({ updated: true }).extend({ action: z.literal('note'), revision, id: id.optional() }),
    z.strictObject({ action: z.literal('forgetNote'), revision, id }),
    z.strictObject({ action: z.literal('starter'), revision, key: z.enum(['review', 'release', 'research']) }),
]);
// A project groups work. Only a team's explicit default affects new requests.
// Workspace associations don't auto-subscribe a team or grant file access.
export function projectPrefix(s, t) {
    return s.projects?.items.find((p) => p.teams.includes(t.id))?.prefix;
}
export function dependencyUsers(s, mid) {
    return (s.projects?.links.filter((edge) => edge.after.some((dep) => dep.mid === mid)).map((edge) => edge.mid) ??
        []);
}
export function blockedBy(s, mid) {
    if (!mid)
        return '';
    const edge = s.projects?.links.find((link) => link.mid === mid);
    if (!edge)
        return '';
    let waiting = '';
    for (const dep of edge.after) {
        const team = s.teams.find((t) => t.missions?.some((m) => m.id === dep.mid));
        const root = team?.missions?.find((m) => m.id === dep.mid);
        if (!team || !root)
            return '前置需求已移除，需核对依赖';
        if (root.accepted)
            continue;
        const name = root.code || root.title;
        if (root.dismissed ||
            team.tasks.some((step) => step.mission === root.id && ['cancelled', 'unknown', 'failed'].includes(step.phase)))
            return '前置需求需处理 · ' + name;
        waiting ||= '等待验收 · ' + name;
    }
    return waiting;
}
export function waitingForOwner(root, steps) {
    if (root.accepted || root.archived || root.dismissed)
        return false;
    return (!!root.hold ||
        !!root.cancelRequested ||
        (!!root.pending && !root.draft && !root.planning) ||
        (!!steps.length && steps.every((a) => a.phase === 'done')) ||
        steps.some((a) => a.phase === 'waiting' ||
            (a.phase === 'review' && a.review !== 'agent') ||
            (['ready', 'blocked'].includes(a.phase) && (!a.approved || !!a.vacancy))));
}
// Cohorts use creation time, not the time at which a user opens this panel.
// Only recorded attempts count. Missing usage or timestamps aren't estimates.
export function usageOf(s, tid, mid, since = 0, now = Date.now()) {
    let total = 0, accepted = 0, attempts = 0, failed = 0, tokens = 0, waitingMs = 0, elapsedMs = 0, measured = 0;
    for (const team of s.teams) {
        if (tid && team.id !== tid)
            continue;
        const included = new Set();
        for (const m of team.missions ?? []) {
            if ((mid && mid !== m.id) || m.created < since)
                continue;
            included.add(m.id);
            total++;
            waitingMs += (m.waitedMs ?? 0) + (m.waitingAt === undefined ? 0 : Math.max(0, now - m.waitingAt));
            if (m.accepted) {
                accepted++;
                if (m.acceptedAt !== undefined && m.acceptedAt >= m.created) {
                    measured++;
                    elapsedMs += m.acceptedAt - m.created;
                }
            }
        }
        for (const step of team.tasks) {
            if (!step.mission || !included.has(step.mission))
                continue;
            for (const a of step.history ?? []) {
                attempts++;
                tokens += a.tokens;
                if (a.phase === 'failed')
                    failed++;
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
    };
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
};
export function templateStatus(view, template, wid, slots) {
    if (!wid || !view.workspaces.some((w) => w.id === wid))
        return '选择工作区';
    if (!template.roles[template.leader] || template.roles[template.leader]?.level !== 'manage')
        return '请从有管理权限的主控重新保存模板';
    if (template.roles.length > Math.min(view.data.limits.members, 12))
        return '超过新团队成员上限';
    const available = view.sessions.filter((r) => r.wid === wid && !r.archived && !r.child);
    if (available.length < template.roles.length)
        return '此工作区还缺 ' + (template.roles.length - available.length) + ' 个主会话';
    if (slots.length !== template.roles.length || slots.some((x) => !x))
        return '为每个角色选择会话';
    if (slots.length !== new Set(slots).size)
        return '同一会话不能绑定多个角色';
    for (const sid of slots) {
        const row = available.find((r) => r.id === sid);
        if (!row)
            return '会话不可用，请重新选择';
        if (row.running ||
            row.pending ||
            view.data.paused.includes(sid) ||
            view.data.workflows?.holds.some((h) => h.sid === sid))
            return '会话忙碌或已暂缓，请重新选择';
    }
    return '';
}
//# sourceMappingURL=projects.js.map