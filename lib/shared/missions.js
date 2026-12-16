export const historical = 'legacy';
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
    if (team.tasks.some((a) => !a.mission))
        roots.push({ id: historical, title: '历史任务', request: '旧版任务，可在步骤详情中归组。', created: 0 });
    return roots
        .map((root) => {
        const steps = team.tasks.filter((a) => (a.mission || historical) === root.id);
        const units = unitsOf(steps);
        const done = units.filter((u) => u.done).length;
        const ready = !!done && done === units.length;
        const status = root.archived
            ? '已归档'
            : root.accepted
                ? '已完成'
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