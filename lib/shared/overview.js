import { desk } from './desk.js';
import { z } from 'zod';
import { session, workspace, engine, names } from './schema.js';
// A navigation refresh should never ship transcripts, results, or worker prompts.
export const overview = z.object({
    desk: desk.optional(),
    timers: z
        .array(z.object({
        id: z.string(),
        tid: z.string(),
        title: z.string(),
        at: z.number(),
        interval: z.number(),
        active: z.boolean(),
    }))
        .optional(),
    sessions: session.array(),
    workspaces: workspace.array(),
    teams: z.array(z.object({
        id: z.string(),
        name: z.string(),
        wid: z.string(),
        leader: z.string(),
        members: z.string().array(),
        at: z.number(),
        paused: z.boolean(),
        done: z.number(),
        total: z.number(),
        running: z.number(),
        attention: z.number(),
        reason: z.string(),
    })),
});
export function summarize({ sessions, workspaces, data }) {
    const roots = sessions
        .filter((r) => r.wid && !r.child && !r.archived)
        .map((r) => (r.blank && r.title === '会话 ' + r.id.slice(-8) ? { ...r, title: '新会话' } : r));
    const rows = new Map(roots.map((r) => [r.id, r]));
    const teams = data.teams.map((t) => {
        const closed = new Set(t.missions?.filter((m) => m.archived || m.accepted).map((m) => m.id));
        const tasks = t.tasks.filter((a) => !a.mission || !closed.has(a.mission));
        const waiting = tasks.filter((a) => a.phase === 'waiting' ||
            a.phase === 'review' ||
            a.phase === 'unknown' ||
            a.phase === 'failed' ||
            (['ready', 'blocked'].includes(a.phase) && (!a.approved || !!a.vacancy)));
        const pending = t.members.some((m) => rows.get(m.sid)?.pending);
        const missing = rows.get(t.leader)?.wid !== t.wid;
        const running = tasks.filter((a) => a.phase === 'running').length;
        const done = tasks.filter((a) => a.phase === 'done').length;
        const review = t.missions?.some((m) => {
            if (closed.has(m.id))
                return false;
            const steps = tasks.filter((a) => a.mission === m.id);
            return m.hold || (steps.length > 0 && steps.every((a) => a.phase === 'done'));
        });
        const latest = t.messages.at(-1);
        const outcome = latest?.from === 'system' && latest.to === 'user' ? latest.text : '';
        const failedPlan = outcome.startsWith('未派发');
        const reason = missing
            ? '主会话不可用'
            : pending
                ? '等待答复'
                : waiting.some((a) => a.vacancy) || outcome.includes('待补齐')
                    ? '待补员'
                    : waiting.some((a) => a.phase === 'failed' || a.phase === 'unknown')
                        ? '需核对'
                        : waiting.length
                            ? '待确认'
                            : failedPlan
                                ? '编排未完成'
                                : review
                                    ? '待终验'
                                    : '';
        return {
            id: t.id,
            name: t.name,
            wid: t.wid,
            leader: t.leader,
            members: t.members.map((m) => m.sid),
            at: tasks.reduce((at, a) => Math.max(at, a.created, a.started), Math.max(t.chatAt ?? 0, latest?.at ?? 0)),
            paused: t.paused,
            done,
            total: tasks.length,
            running,
            attention: reason ? waiting.length || 1 : 0,
            reason,
        };
    });
    // Expose the scheduler's committed time, never a computed next run or the
    // workflow's private instructions. A running recurrence rearms on finish.
    const enabled = new Set(teams.filter((t) => !t.paused).map((t) => t.id));
    const timers = data.workflows?.flows.flatMap((flow) => {
        const { trigger, phase } = flow;
        if (trigger.kind !== 'timer' ||
            !enabled.has(flow.team) ||
            flow.paused ||
            flow.expired ||
            !(phase === 'armed' || (phase === 'active' && trigger.interval)))
            return [];
        return [
            {
                id: flow.id,
                tid: flow.team,
                title: flow.name,
                at: trigger.at,
                interval: trigger.interval,
                active: phase === 'active',
            },
        ];
    });
    return { sessions: roots, workspaces, teams, ...(timers?.length && { timers }) };
}
export function filterOverview(data, query) {
    const terms = query.trim().toLowerCase().split(/\s+/);
    const bySpace = new Map(data.workspaces.map((w) => [w.id, w]));
    const match = (text) => terms.every((term) => text.includes(term));
    const space = (wid) => {
        const row = bySpace.get(wid);
        return row?.title === 'default-workspace' ? '默认工作区' : row?.title || row?.path || '未知工作区';
    };
    const byId = new Map(data.sessions.map((row) => [row.id, row]));
    const keywords = new Map(data.sessions.map((r) => [
        r.id,
        [r.title, space(r.wid), names[engine(r.provider)], r.model].join(' ').toLowerCase(),
    ]));
    const teams = data.teams
        .filter((t) => match([t.name, space(t.wid), ...t.members.map((id) => keywords.get(id))].join(' ').toLowerCase()))
        .sort((a, b) => Number(!!b.attention) - Number(!!a.attention) ||
        Number(!!b.running) - Number(!!a.running) ||
        b.at - a.at);
    const sessions = data.sessions.filter((r) => match(keywords.get(r.id)));
    return { sessions, teams, space, byId };
}
//# sourceMappingURL=overview.js.map