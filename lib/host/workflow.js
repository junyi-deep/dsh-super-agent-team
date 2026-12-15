import { createHash, randomUUID } from 'node:crypto';
import { emptyWorkflows, workflowRequest, } from '../shared/workflow.js';
import { applyCommand, findTeam, getTask, guardPlanApproval, live, member, need, planApprovalVersion, requireLevel, } from './board.js';
import { addMission } from './missions.js';
// A missing reset time needs a deliberate wake. Only structured provider
// failures count, never text written by an assistant or returned by a tool.
export function quotaUntil(error, at) {
    if (error.code !== 'RATE_LIMIT' && error.status !== 429 && error.code !== 'QUOTA_EXCEEDED')
        return;
    const ms = error.providerRetryAfterMs;
    if (ms === undefined || !Number.isFinite(ms) || ms < 0 || at + ms > 8640000000000000)
        return 0;
    return Math.ceil(at + ms);
}
export function pauseQuota(s, sid, until, now = Date.now()) {
    if (until === undefined || (until && until <= now))
        return;
    const w = (s.workflows ??= emptyWorkflows());
    const prior = w.holds.find((h) => h.sid === sid && h.reason === 'quota');
    if (prior)
        prior.until = prior.until && until ? Math.max(prior.until, until) : 0;
    else
        w.holds.push({ sid, reason: 'quota', until });
}
function pin(c, t, sid) {
    const session = live(c, sid), m = member(t, sid);
    requireLevel(m, 'work');
    need(m.wid === session.wid, '执行会话已移动');
    need(!m.provider || m.provider === session.provider, '请先确认成员的当前内核');
    return { wid: m.wid, provider: session.provider };
}
function latestMatch(t, match) {
    return t.messages.findLast((m) => m.from === 'user' && !m.to && !m.task && m.text.trim() === match)?.id;
}
function due(s, f, now) {
    if (f.phase === 'done' || f.phase === 'blocked')
        return;
    const team = s.teams.find((t) => t.id === f.team);
    if (!team)
        return 'missing';
    if (f.phase === 'active') {
        const last = f.history.at(-1);
        const tasks = team.tasks.filter((a) => a.mission === last.mission);
        if (!tasks.length)
            return 'missing';
        if (tasks.every((a) => a.phase === 'done'))
            return 'finish';
        if (tasks.some((a) => ['failed', 'cancelled', 'unknown'].includes(a.phase)))
            return 'check';
        if (!f.expired &&
            f.approvalMinutes &&
            now >= last.at + f.approvalMinutes * 60000 &&
            tasks.some((a) => !a.approved && ['ready', 'blocked'].includes(a.phase)))
            return 'timeout';
        return;
    }
    if (f.paused || team.paused)
        return;
    const trigger = f.trigger;
    switch (trigger.kind) {
        case 'timer':
            if (now >= trigger.at)
                return 'launch';
            break;
        case 'task': {
            const task = team.tasks.find((a) => a.id === trigger.task);
            if (!task)
                return 'missing';
            if (task.phase === trigger.phase)
                return 'launch';
            break;
        }
        case 'message': {
            const id = latestMatch(team, trigger.match);
            if (id && id !== f.cursor)
                return 'launch';
            break;
        }
    }
}
export function workflowDue(s, now = Date.now()) {
    const w = s.workflows;
    return !!w && (w.holds.some((h) => h.until > 0 && h.until <= now) || w.flows.some((f) => due(s, f, now)));
}
// Stage the whole chain separately. A vanished final assignee must never
// leave the earlier steps approved on the real board.
function launch(s, c, f, now) {
    const team = findTeam(s, f.team);
    const t = structuredClone(team);
    // Creating a task only updates its team and appends wait notifications.
    // Avoid copying unrelated teams, workflow definitions and session history.
    const staged = { ...s, teams: [t], jobs: s.jobs.slice() };
    need(!t.paused, '团队已暂停');
    const start = t.tasks.length;
    const mission = addMission(t, f.name);
    let previous;
    for (const step of f.steps) {
        const current = pin(c, t, step.sid);
        need(current.wid === step.wid && current.provider === step.provider, '会话目录或内核已改变，请重新创建工作流');
        previous = applyCommand(staged, c, {
            action: 'task',
            team: t.id,
            mission,
            sid: step.sid,
            review: step.review,
            title: step.text.trim().replace(/\s+/g, ' ').slice(0, 60),
            text: step.text,
            deps: previous ? [previous] : [],
        });
    }
    guardPlanApproval(t, start, f.approvalVersion);
    s.teams[s.teams.indexOf(team)] = t;
    s.jobs = staged.jobs;
    f.history = [...f.history.slice(-19), { mission, at: now }];
    f.expired = false;
    f.phase = 'active';
    f.note = '';
    if (f.trigger.kind === 'message')
        f.cursor = latestMatch(t, f.trigger.match);
}
export function tickWorkflows(s, c, now = Date.now()) {
    const w = s.workflows;
    if (!w)
        return;
    w.holds = w.holds.filter((h) => !h.until || h.until > now);
    for (const f of w.flows) {
        const event = due(s, f, now);
        if (!event)
            continue;
        switch (event) {
            case 'launch':
                try {
                    launch(s, c, f, now);
                }
                catch (error) {
                    f.phase = 'blocked';
                    f.note = error instanceof Error ? error.message : '无法创建本轮任务';
                }
                break;
            case 'finish': {
                const trigger = f.trigger;
                if (trigger.kind === 'timer' && trigger.interval) {
                    const ms = trigger.interval * 60000;
                    trigger.at += Math.max(1, Math.floor((now - trigger.at) / ms) + 1) * ms;
                }
                f.phase =
                    trigger.kind === 'task' || (trigger.kind === 'timer' && !trigger.interval) ? 'done' : 'armed';
                f.note = '';
                f.expired = false;
                break;
            }
            case 'timeout': {
                const root = findTeam(s, f.team).missions?.find((m) => m.id === f.history.at(-1)?.mission);
                if (root && !root.hold) {
                    root.hold = true;
                    root.holdReason = 'approval-timeout';
                }
                f.expired = true;
                f.note = '计划审批超时，请在任务树确认范围并审批';
                break;
            }
            case 'check':
                f.phase = 'blocked';
                f.note = '请在任务树核对失败、取消或未知的步骤，再恢复工作流';
                break;
            case 'missing':
                f.phase = 'blocked';
                f.note = '关联任务已删除，未自动重放';
                break;
        }
    }
}
export function changeWorkflow(s, c, q, now = Date.now()) {
    if ('revision' in q)
        need(q.revision === s.revision, '状态已改变，请核对后重试');
    const w = (s.workflows ??= emptyWorkflows());
    switch (q.action) {
        case 'group':
            if (q.name)
                live(c, q.sid);
            w.groups = w.groups.filter((g) => g.sid !== q.sid);
            if (q.name)
                w.groups.push({ sid: q.sid, name: q.name });
            return { ok: true, note: q.name ? '已更新会话分组' : '已移出分组' };
        case 'snooze':
            live(c, q.sid);
            need(!q.until || q.until > now, '请选择未来的唤醒时间');
            w.holds = w.holds.filter((h) => h.sid !== q.sid || h.reason !== 'snooze');
            w.holds.push({ sid: q.sid, until: q.until, reason: 'snooze' });
            return { ok: true, note: '已暂缓该会话的团队派发，当前对话不受影响' };
        case 'wake':
            w.holds = w.holds.filter((h) => h.sid !== q.sid);
            return {
                ok: true,
                note: s.paused.includes(q.sid) ? '已解除暂缓，手动暂停仍生效' : '已解除暂缓，失败任务仍需核对',
            };
        case 'create': {
            const d = q.definition, t = findTeam(s, d.team);
            need(w.flows.length < 128, '工作流数量已达上限，请先清理历史工作流');
            if (d.trigger.kind === 'task')
                getTask(t, d.trigger.task);
            const flow = {
                ...d,
                id: randomUUID(),
                approvalVersion: planApprovalVersion(t),
                history: [],
                expired: false,
                paused: false,
                phase: 'armed',
                note: '',
                steps: d.steps.map((step) => ({ ...step, ...pin(c, t, step.sid) })),
            };
            if (d.trigger.kind === 'message')
                flow.cursor = latestMatch(t, d.trigger.match);
            w.flows.push(flow);
            return { ok: true, note: '已保存工作流', id: flow.id };
        }
        case 'signal': {
            const flow = need(w.flows.find((f) => f.id === q.id && f.trigger.kind === 'manual'), '找不到可触发的手动工作流');
            // Monotonic owner-issued event IDs survive process restarts. A retry of
            // an acknowledged event never creates another mission, even after a run.
            if (q.sequence <= (flow.sequence ?? 0))
                return { ok: true, note: '重复或过期的事件已忽略' };
            need(!flow.paused && flow.phase === 'armed', '工作流忙碌或暂停，请稍后以相同序号重试');
            launch(s, c, flow, now);
            flow.sequence = q.sequence;
            return { ok: true, note: '已接收本地事件', id: flow.history.at(-1).mission };
        }
        case 'control': {
            const f = need(w.flows.find((f) => f.id === q.id), '工作流已删除');
            switch (q.op) {
                case 'delete':
                    w.flows = w.flows.filter((v) => v !== f);
                    return { ok: true, note: '已删除工作流，已创建的团队任务保留' };
                case 'pause':
                    f.paused = true;
                    return { ok: true, note: '已暂停新触发，已创建的团队任务不受影响' };
                case 'resume': {
                    const t = findTeam(s, f.team);
                    if (f.phase === 'blocked') {
                        const run = f.history.at(-1);
                        if (run) {
                            const steps = t.tasks.filter((a) => a.mission === run.mission);
                            need(steps.length && !steps.some((a) => ['cancelled', 'failed', 'unknown'].includes(a.phase)), '请先在任务树核对并处理上轮任务');
                            f.phase = 'active';
                        }
                        else
                            f.phase = 'armed';
                        f.note = '';
                    }
                    f.paused = false;
                    return { ok: true, note: '已恢复工作流' };
                }
                case 'fire':
                    need(f.trigger.kind === 'manual' && f.phase === 'armed' && !f.paused, '请等待本轮完成或恢复工作流');
                    launch(s, c, f, now);
                    return { ok: true, note: '已创建本轮任务，审批跟随团队设置' };
            }
        }
    }
}
// Only expose pending human messages. Never let queue editing turn system
// context, delegated work, attachments or a stale selection into a new prompt.
async function nativeQueue(ctx, q) {
    const sid = q.sid;
    need(ctx.workspaceRegistry.list().some((w) => w.sessionIds.includes(sid)) &&
        !ctx.workspaceRegistry.archivedSessionIds.includes(sid), '会话已归档或移出工作区');
    const agent = ctx.agents.get(sid);
    need(agent?.session.header.origin !== 'subagent', '请从原生子代理页面管理');
    const items = agent
        ? [...agent.inbox.nextTurn, ...agent.inbox.nextStep].filter((m) => m.source.kind === 'user')
        : [];
    const queue = items.map((m) => {
        const steering = !!agent?.inbox.nextStep.includes(m);
        const text = m.content.map((b) => (b.type === 'text' ? b.text : '[附件]')).join('');
        return {
            id: m.id,
            text: text.slice(0, 12000),
            steering,
            steerable: !steering && agent?.status === 'running',
            version: createHash('sha256')
                .update(JSON.stringify([steering, m.content]))
                .digest('hex'),
            editable: m.content.length === 1 && m.content[0]?.type === 'text' && text.length <= 12000,
        };
    });
    if (q.action === 'queue')
        return { ok: true, note: agent ? '' : '此会话未载入，请打开原生对话后再刷新。', queue };
    const item = need(queue.find((i) => i.id === q.item && i.version === q.version), '消息已更新或被取走，请刷新');
    if (q.action === 'edit')
        need(item.editable, '请在原生对话中处理附件和富文本');
    if (q.action === 'steer')
        need(item.steerable, '当前回合不再接受插话');
    await ctx.sessionController.updateQueue({
        sessionId: sid,
        itemId: item.id,
        action: q.action === 'edit' ? { kind: 'edit', content: [{ type: 'text', text: q.text }] } : { kind: q.action },
    });
    return {
        ok: true,
        note: q.action === 'edit' ? '已保存排队消息' : q.action === 'steer' ? '已插入当前回合' : '已移出队列',
    };
}
export async function runWorkflow(ctx, engine, request) {
    const parsed = workflowRequest.safeParse(request);
    if (!parsed.success)
        return { ok: false, note: '请检查工作流参数' };
    const q = parsed.data;
    try {
        if ('revision' in q || q.action === 'signal')
            return await engine.workflowWrite((s, c) => changeWorkflow(s, c, q));
        return await nativeQueue(ctx, q);
    }
    catch (e) {
        return { ok: false, note: e instanceof Error ? e.message : '操作未完成，请刷新后重试' };
    }
}
//# sourceMappingURL=workflow.js.map