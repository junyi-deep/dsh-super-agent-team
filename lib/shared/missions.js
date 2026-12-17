import { dependencyUsers } from './projects.js';
export const historical = 'legacy';
// Planning jobs use mid, step messages use task, and wait notifications
// use refs. An explicit one-hop reply may carry only the parent job ID.
export function missionRecords(s, t, mid) {
    const steps = t.tasks.filter((a) => a.mission === mid);
    const ids = new Set(steps.map((a) => a.id));
    const jobs = s.jobs.filter((j) => j.tid === t.id);
    const direct = new Set(jobs
        .filter((j) => j.mid === mid || ids.has(j.task) || j.refs?.some((id) => ids.has(id)))
        .map((j) => j.id));
    return {
        steps,
        ids,
        jobs: jobs.filter((j) => direct.has(j.id) || (j.inReplyTo && direct.has(j.inReplyTo))),
    };
}
// Display the same reason in the UI and recheck it on the serialized write.
export function missionBlocker(s, t, root, action, records = missionRecords(s, t, root.id)) {
    const { steps, ids, jobs } = records;
    if (root.id === historical)
        return '请先将历史步骤归组';
    if (root.planning)
        return '主控正在规划，请等待本轮结束';
    if (root.cancelRequested)
        return '请先处理来源的取消请求';
    if (steps.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)))
        return '仍有执行中的步骤或结果未知，请先停止或核对';
    if (jobs.some((j) => j.phase === 'sent'))
        return '还有关联消息正在处理';
    const external = root.external || s.intake?.tickets.some((x) => x.mission === root.id);
    if (action === 'archiveMission') {
        if (root.archived)
            return '';
        if (root.dismissed)
            return '需求已中止';
        if (external && !root.accepted)
            return '请先完成外部工单的最终验收';
        // Final acceptance can enqueue the last delivery notice. Archiving the
        // completed group must not cancel it or wait for the recipient to wake.
        if (!root.accepted &&
            (jobs.some((j) => j.phase === 'queued') || t.waits.some((w) => w.ids.some((id) => ids.has(id)))))
            return '请先处理关联的排队消息或等待';
        if (steps.some((a) => a.approved && ['ready', 'blocked'].includes(a.phase)))
            return '仍有已批准的步骤排队中，请先停止或等待执行完成';
        return '';
    }
    if (external || s.intake?.outbox.some((x) => x.mission === root.id))
        return '外部工单需保留来源和回执，终验后可归档';
    if (dependencyUsers(s, root.id).length ||
        t.tasks.some((a) => a.mission !== root.id && a.deps.some((d) => ids.has(d))))
        return '其他主任务依赖此结果，请先解除引用';
    if (s.workflows?.flows.some((f) => f.team === t.id &&
        ((f.trigger.kind === 'task' && ids.has(f.trigger.task)) ||
            f.history.some((h) => h.mission === root.id))))
        return '工作流仍在引用此任务，请先解除引用';
    if (t.waits.some((w) => w.ids.some((id) => ids.has(id)) && w.ids.some((id) => !ids.has(id))) ||
        jobs.some((j) => (j.task && !ids.has(j.task)) ||
            (j.mid && j.mid !== root.id) ||
            (j.refs?.some((id) => !ids.has(id)) &&
                (j.task || j.mid || j.inReplyTo || !['received', 'cancelled'].includes(j.phase)))))
        return '存在跨主任务等待或消息，请先处理关联记录';
    return '';
}
export function unitsOf(steps) {
    const groups = new Map();
    for (const a of steps) {
        const id = a.unit || a.id;
        if (!groups.has(id))
            groups.set(id, []);
        groups.get(id).push(a);
    }
    return Array.from(groups, ([id, tasks]) => ({
        id,
        title: tasks[0].unit || tasks[0].title,
        tasks,
        done: tasks.every((a) => a.phase === 'done'),
        status: statusOf(tasks),
    }));
}
function statusOf(tasks) {
    if (tasks.some((a) => ['failed', 'unknown'].includes(a.phase)))
        return '需处理';
    if (tasks.some((a) => a.phase === 'review' ||
        a.phase === 'waiting' ||
        a.vacancy ||
        (!a.approved && ['ready', 'blocked'].includes(a.phase))))
        return '待确认';
    if (tasks.some((a) => a.phase === 'running'))
        return '执行中';
    if (tasks.some((a) => a.phase === 'cancelled'))
        return '已中止';
    if (tasks.every((a) => a.phase === 'done'))
        return '已交付';
    return '排队中';
}
export function missionsOf(team) {
    const roots = [...(team.missions ?? [])];
    const byRoot = new Map();
    for (const a of team.tasks) {
        const key = a.mission || historical;
        const group = byRoot.get(key);
        if (group)
            group.push(a);
        else
            byRoot.set(key, [a]);
    }
    if (byRoot.has(historical))
        roots.push({ id: historical, title: '历史任务', request: '旧版任务，可在步骤详情中归组。', created: 0 });
    return roots
        .map((root) => {
        const steps = byRoot.get(root.id) ?? [];
        const units = unitsOf(steps);
        const done = units.filter((u) => u.done).length;
        const ready = !!done && done === units.length;
        const status = root.archived
            ? '已归档'
            : root.accepted
                ? '已完成'
                : root.dismissed
                    ? '已中止'
                    : root.cancelRequested
                        ? '待确认取消'
                        : root.planning
                            ? '规划中'
                            : root.pending
                                ? root.draft
                                    ? '待办'
                                    : '待确认'
                                : !steps.length
                                    ? '待办'
                                    : root.hold
                                        ? '待确认范围'
                                        : ready && root.id !== historical
                                            ? '待终验'
                                            : statusOf(steps);
        const rank = root.archived
            ? 4
            : root.accepted
                ? 3
                : ready || ['待确认范围', '需处理', '待确认'].includes(status)
                    ? 0
                    : status === '执行中'
                        ? 1
                        : 2;
        const completedSteps = steps.filter((step) => step.phase === 'done').length;
        return { ...root, units, done, steps, completedSteps, ready, status, rank };
    })
        .sort((a, b) => a.rank - b.rank || b.created - a.created);
}
//# sourceMappingURL=missions.js.map