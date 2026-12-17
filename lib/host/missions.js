import { randomUUID } from 'node:crypto';
import { autoApproves } from '../shared/schema.js';
import { missionBlocker, missionRecords, unitsOf } from '../shared/missions.js';
// Use the host's structured goal, or the current turn if there is no goal.
// Unit names alone are not unique across projects or even across requests.
export function assignmentScope(events) {
    const change = events.findLast((e) => e.type === 'goal/change');
    const goal = change?.data?.goal;
    if (goal?.phase === 'active' && typeof goal.id === 'string' && goal.id && goal.id.length <= 240) {
        const heading = typeof goal.objective === 'string' ? goal.objective.split(/[：。\r\n]/, 1)[0]?.trim() : '';
        return { key: 'goal:' + goal.id, title: heading?.slice(0, 60) || '团队目标' };
    }
    const event = events.findLast((e) => e.type === 'turn/start' || e.type === 'turn/end');
    const turn = event?.data?.turn;
    if (event?.type === 'turn/start' && Number.isInteger(turn))
        return { key: 'turn:' + turn, title: '第 ' + turn + ' 轮团队任务' };
}
export function assignmentMission(t, sid, scope) {
    const existing = t.missions?.find((m) => m.source?.sid === sid && m.source.key === scope.key && !m.archived && !m.accepted);
    if (existing)
        return existing.id;
    const id = addMission(t, scope.title);
    rootOf(t, id).source = { sid, key: scope.key };
    return id;
}
export function addMission(t, request) {
    const root = {
        id: randomUUID(),
        title: request.replace(/\s+/g, ' ').trim().slice(0, 60) || '团队任务',
        request,
        created: Date.now(),
    };
    (t.missions ??= []).push(root);
    return root.id;
}
export function rootOf(t, id) {
    const root = t.missions?.find((r) => r.id === id);
    if (!root)
        throw Error('主任务已不存在');
    return root;
}
export function attach(t, a, mission, unit) {
    const root = rootOf(t, mission ?? addMission(t, a.title));
    if (root.archived || root.accepted)
        throw Error('请先恢复或重新打开主任务');
    a.mission = root.id;
    a.unit = unit;
    const size = unitsOf(t.tasks.filter((x) => x.mission === root.id)).length;
    if (size > 8)
        root.hold = true;
}
export function record(a, tokens) {
    if (!a.attempt)
        return;
    const history = (a.history ??= []);
    const previous = history.find((v) => v.number === a.attempt);
    const entry = {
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
    };
    if (previous)
        Object.assign(previous, entry);
    else
        history.push(entry);
}
// Include the starting step and every transitive consumer, regardless of task order.
export function downstream(steps, start) {
    const consumers = new Map();
    for (const step of steps)
        for (const id of step.deps) {
            if (!consumers.has(id))
                consumers.set(id, []);
            consumers.get(id).push(step.id);
        }
    const ids = new Set([start]);
    for (const id of ids)
        for (const child of consumers.get(id) ?? [])
            ids.add(child);
    return ids;
}
export function control(s, t, q) {
    if (q.revision === undefined)
        throw Error('请刷新后确认当前任务');
    const root = rootOf(t, q.mission);
    if (q.action === 'archiveMission' || q.action === 'deleteMission') {
        const records = missionRecords(s, t, root.id);
        const reason = missionBlocker(s, t, root, q.action, records);
        if (reason)
            throw Error(reason);
        if (q.action === 'archiveMission') {
            if (q.flag === undefined)
                throw Error('请选择归档或恢复');
            root.archived = q.flag;
            return;
        }
        const { ids, jobs } = records;
        const removed = new Set();
        for (const job of jobs) {
            // A completed multi-mission wait belongs to the surviving steps too.
            const remaining = job.refs?.filter((id) => !ids.has(id));
            if (remaining?.length)
                job.refs = remaining;
            else
                removed.add(job);
        }
        t.tasks = t.tasks.filter((a) => !ids.has(a.id));
        t.missions = t.missions.filter((r) => r.id !== root.id);
        t.messages = t.messages.filter((m) => !ids.has(m.task));
        t.waits = t.waits.filter((w) => !w.ids.some((d) => ids.has(d)));
        s.jobs = s.jobs.filter((j) => !removed.has(j));
        // normalizeDesk prunes the mission's project links and private notes in
        // this transaction. Keep numbering and incoming-message deduplication.
        return;
    }
    if (root.archived)
        throw Error('请先恢复主任务');
    const steps = t.tasks.filter((a) => a.mission === root.id);
    const delivered = steps.length > 0 && steps.every((a) => a.phase === 'done');
    if (q.action === 'confirmScope') {
        root.hold = false;
        delete root.holdReason;
        return;
    }
    if (q.action === 'acceptMission') {
        if (!delivered || root.hold || root.pending || root.planning || root.cancelRequested)
            throw Error('请先完成全部子任务和范围确认');
        root.accepted = q.flag !== false;
        return;
    }
    if (q.action !== 'rework')
        throw Error('未知操作');
    if (root.planning)
        throw Error('主控正在规划');
    const selected = steps.find((a) => a.id === q.task);
    if (!selected || !['done', 'review'].includes(selected.phase))
        throw Error('请先选择已交付的步骤');
    const ids = downstream(steps, selected.id);
    const affected = steps.filter((a) => ids.has(a.id));
    if (t.tasks.some((a) => a.mission !== root.id && a.deps.some((d) => ids.has(d))))
        throw Error('其他主任务依赖此结果，请先解除引用');
    if (affected.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)))
        throw Error('仍有执行中的步骤或结果未知，请先停止或核对');
    const related = (j) => j.tid === t.id && (ids.has(j.task) || j.refs?.some((d) => ids.has(d)));
    if (s.jobs.some((j) => related(j) && j.phase === 'sent'))
        throw Error('还有关联消息正在处理');
    root.accepted = false;
    for (const a of affected) {
        if (!['done', 'review'].includes(a.phase))
            continue;
        if (!a.history?.some((x) => x.number === a.attempt))
            record(a);
        if (a === selected && q.text)
            a.description += '\n修改意见：' + q.text;
        a.phase = 'ready';
        a.approved = autoApproves(t);
        a.run = a.result = a.proof = '';
        a.note = a === selected ? '退回修改' : '依赖已变更，待复验';
    }
    for (const j of s.jobs)
        if (related(j) && j.phase === 'queued')
            j.phase = 'cancelled';
}
//# sourceMappingURL=missions.js.map