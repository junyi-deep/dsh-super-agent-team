import { blockedBy } from '../shared/projects.js';
import { attach, control, record, downstream } from './missions.js';
import { randomUUID } from 'node:crypto';
import { autoApproves, defaults, engines, levels, } from '../shared/schema.js';
const uid = () => randomUUID();
export function need(v, error = '缺少有效参数') {
    if (!v)
        throw Error(error);
    return v;
}
export const active = (t) => t.phase === 'running' || t.phase === 'waiting';
export const terminal = (t) => ['done', 'failed', 'cancelled'].includes(t.phase);
export const findTeam = (s, id) => need(s.teams.find((t) => t.id === id), '团队不存在');
export const member = (t, id) => need(t.members.find((m) => m.sid === id), '会话未加入团队');
export const getTask = (t, id) => need(t.tasks.find((a) => a.id === id), '任务不存在');
export const ready = (team, task) => task.deps.every((id) => getTask(team, id).phase === 'done');
export function limit(s, t, k) {
    const a = s.limits[k], b = t.limits[k];
    return k === 'tokens' && (!a || !b) ? a || b : Math.min(a, b);
}
export function requireLevel(m, level) {
    need(levels.indexOf(m.level) >= levels.indexOf(level), '成员权限不足');
}
export function planApprovalVersion(t) {
    return autoApproves(t) ? (t.planApprovalVersion ?? 0) : undefined;
}
// Even an off/on cycle invalidates in-flight approval. Older proposals with
// no recorded grant are safely imported as drafts in the same transaction.
export function guardPlanApproval(t, start, version) {
    if (version !== undefined && version === planApprovalVersion(t))
        return;
    for (const a of t.tasks.slice(start))
        a.approved = false;
}
export function live(c, id) {
    return need(c.sessions.find((r) => r.id === id && !r.archived && !r.child && r.wid), '找不到可用的工作区根会话');
}
function message(t, from, text, to = '', task = '', hop = 0) {
    const row = { id: uid(), from, to, task, text: text.slice(0, 12000), at: Date.now(), hop };
    t.messages.push(row);
    return row;
}
export function notify(s, t, from, sid, body, task = '', hop = 1, { refs, replyMode, inReplyTo } = {}) {
    if (!sid || from === sid || hop > limit(s, t, 'hops'))
        return;
    const recipient = member(t, sid);
    requireLevel(recipient, 'chat');
    if (s.jobs.some((j) => j.phase === 'queued' &&
        j.tid === t.id &&
        j.sid === sid &&
        j.from === from &&
        j.replyMode === replyMode &&
        j.inReplyTo === inReplyTo &&
        j.task === task &&
        j.body === body &&
        JSON.stringify(j.refs) === JSON.stringify(refs)))
        return;
    s.jobs.push({
        id: uid(),
        refs,
        replyMode,
        inReplyTo,
        tid: t.id,
        sid,
        from,
        task,
        body: body.slice(0, 12000),
        hop,
        at: Date.now(),
        phase: 'queued',
        run: '',
    });
}
export const readOnlyDelivery = (job) => !!job?.botMessage || job?.replyMode === 'receipt' || job?.replyMode === 'notice';
// A dispatched turn settles when it ends. A later reply cannot resume its
// task or replace an answer already returned to the original caller.
export const canRequestReply = (s, t, run) => !run && limit(s, t, 'hops') >= 2;
export function deliveryAllowed(t, j, catalog) {
    const granted = (sid) => {
        const m = t.members.find((m) => m.sid === sid);
        return (!!m &&
            m.level !== 'read' &&
            (!catalog || catalog.sessions.some((r) => r.id === sid && !r.child && !r.archived && r.wid === m.wid)));
    };
    if (j.botMessage) {
        const { sourceWorkspace, handle } = j.botMessage;
        return (t.leader === j.sid &&
            t.bot?.handle === handle &&
            t.bot.accepting &&
            granted(j.sid) &&
            t.members.some((m) => m.sid === j.sid && m.wid === t.wid && m.level === 'manage') &&
            (!catalog ||
                catalog.sessions.some((r) => r.id === j.from && r.wid === sourceWorkspace && !r.archived && !r.child)));
    }
    return ((!j.mid ||
        !!(j.plan &&
            t.leader === j.sid &&
            t.mode !== 'manual' &&
            t.missions?.some((m) => m.id === j.mid && m.planning === j.id))) &&
        granted(j.sid) &&
        (!j.replyMode || (t.mode !== 'manual' && granted(j.from))));
}
// A point-to-point question gets exactly one return trip. An explicit answer
// sent via the tool supersedes the implicit answer from the assistant's final
// message. Never interpret the body as a command, a destination or a grant.
export function acceptReply(s, t, j, text) {
    if (j.phase !== 'sent')
        return;
    j.phase = 'received';
    if (j.replyMode === 'answered' || readOnlyDelivery(j) || !text.trim())
        return;
    message(t, j.sid, text, j.from, j.task, j.hop);
    if (j.replyMode === 'request' && !t.paused && deliveryAllowed(t, j))
        notify(s, t, j.sid, j.from, text, j.task, j.hop + 1, { replyMode: 'receipt', inReplyTo: j.id });
}
export function settle(s, t, a, phase, note, notifyLeader = true) {
    a.phase = phase;
    a.note = note.slice(0, 500);
    if (phase !== 'ready' && (a.run || !a.history?.some((h) => h.number === a.attempt)))
        record(a);
    message(t, 'system', a.title + ' · ' + note, '', a.id);
    if (phase === 'review' && a.review === 'agent' && a.reviewer) {
        notify(s, t, a.sid, a.reviewer, '请验收任务 ' +
            a.id +
            ' ' +
            a.title +
            '\n' +
            a.result +
            '\n用 super_team 的 approve 或 reject 提交验收。', a.id, (a.hop ?? 0) + 1);
    }
    if (notifyLeader &&
        !t.missions?.some((m) => m.external && m.id === a.mission) &&
        terminal(a) &&
        !t.paused &&
        t.leader &&
        t.leader !== a.sid &&
        t.mode !== 'manual' &&
        !t.waits.some((w) => w.sid === t.leader && w.ids.includes(a.id))) {
        notify(s, t, a.sid, t.leader, '任务 ' + a.id + ' ' + phase + ' ' + a.title + '\n' + (a.result || note), a.id, (a.hop ?? 0) + 1);
    }
}
function hasCycle(tasks) {
    const seen = new Set(), path = new Set();
    const visit = (id) => {
        if (path.has(id))
            return true;
        if (seen.has(id))
            return false;
        path.add(id);
        const cyclic = need(tasks.find((x) => x.id === id), '依赖任务不存在').deps.some(visit);
        path.delete(id);
        seen.add(id);
        return cyclic;
    };
    return tasks.some((a) => visit(a.id));
}
export function refresh(s, now = Date.now()) {
    for (const t of s.teams) {
        for (const a of t.tasks)
            if (['ready', 'blocked'].includes(a.phase))
                a.phase = a.sid && !a.vacancy && ready(t, a) ? 'ready' : 'blocked';
        if (t.paused)
            continue;
        t.waits = t.waits.filter((w) => {
            const matches = w.ids.map((id) => getTask(t, id));
            const ended = matches.some((a) => ['failed', 'cancelled', 'unknown'].includes(a.phase)) ||
                (w.any ? matches.some(terminal) : matches.every(terminal));
            if (!ended && now < w.until)
                return true;
            const body = (ended ? '等待条件已满足' : '等待超时') +
                '\n' +
                matches.map((a) => a.title + ' ' + a.phase + ' ' + a.result.slice(0, 1000)).join('\n');
            notify(s, t, 'system', w.sid, body, '', (w.hop ?? 0) + 1, { refs: w.ids });
            return false;
        });
    }
}
export function applyCommand(s, c, q, actor = 'user', hop = 0, run) {
    const owner = actor === 'user';
    const admin = () => need(owner, '仅工作区所有者可操作');
    if (q.revision !== undefined)
        need(q.revision === s.revision, '数据已更新，请刷新后重试');
    if (q.action === 'team') {
        const wid = need(q.workspace);
        need(c.workspaces.some((w) => w.id === wid), '工作区不存在');
        const template = q.template
            ? need(s.templates.find((x) => x.id === q.template), '模板不存在')
            : undefined;
        if (template) {
            admin();
            need(q.deps?.length === template.roles.length && new Set(q.deps).size === q.deps.length, '每个角色需要不同会话');
            need(template.roles.length <= Math.min(s.limits.members, defaults.members), '团队人数超过限制');
        }
        const lead = template ? q.deps?.[template.leader] : owner ? q.sid : actor;
        if (lead)
            need(live(c, lead).wid === wid, '初始负责人须在本工作区');
        const mode = owner ? (q.mode ?? 'plan') : 'plan';
        need(lead || mode !== 'auto', '自主模式需要负责人');
        const t = {
            id: uid(),
            wid,
            name: need(q.title),
            goal: q.text ?? '',
            leader: lead ?? '',
            mode,
            limits: { ...defaults },
            used: 0,
            paused: false,
            members: [],
            tasks: [],
            messages: [],
            waits: [],
        };
        if (template)
            t.members = template.roles.map((m, i) => {
                const r = live(c, q.deps?.[i]);
                need(r.wid === wid);
                return { ...m, sid: r.id, wid, depth: 0, provider: r.provider, model: r.model };
            });
        else if (lead) {
            const r = live(c, lead);
            t.members.push({
                sid: lead,
                wid,
                level: 'manage',
                role: '负责人',
                instructions: '',
                provider: r.provider,
                model: r.model,
                depth: 0,
            });
        }
        s.teams.push(t);
        return t.id;
    }
    if (q.action === 'limits' && !q.team) {
        admin();
        s.limits = need(q.limits);
        return '';
    }
    if (q.action === 'queue') {
        admin();
        const id = need(q.sid);
        s.paused = s.paused.filter((i) => i !== id);
        if (q.flag)
            s.paused.push(id);
        return '';
    }
    if (q.action === 'forget') {
        admin();
        s.templates = s.templates.filter((x) => x.id !== q.template);
        return '';
    }
    const t = findTeam(s, q.team);
    const inbox = run && !owner
        ? s.jobs.find((j) => j.run === run && j.tid === t.id && j.sid === actor && j.phase === 'sent')
        : undefined;
    const caller = owner ? undefined : member(t, actor);
    const manages = owner || caller?.level === 'manage';
    const manage = () => need(manages, '需要团队管理权限');
    if (!owner) {
        need(!readOnlyDelivery(inbox), '本轮只接收消息，不能继续自动派发');
        need(!t.paused || q.action === 'report', '团队已暂停');
        need(live(c, actor).wid === caller?.wid, '工作区已改变');
        requireLevel(need(caller), 'chat');
    }
    const sid = q.sid ?? '';
    const id = () => need(sid);
    const archived = new Set(t.missions?.filter((m) => m.archived).map((m) => m.id));
    const task = (key = q.task) => {
        const step = getTask(t, key);
        need(!step.mission || !archived.has(step.mission), '请先恢复主任务');
        return step;
    };
    const worker = (value) => {
        const m = member(t, value);
        requireLevel(m, 'work');
        need(live(c, value).wid === m.wid, '成员目录已改变');
        return m;
    };
    switch (q.action) {
        case 'acceptMission':
        case 'archiveMission':
        case 'confirmScope':
        case 'deleteMission':
        case 'rework':
            admin();
            control(s, t, q);
            break;
        case 'group': {
            admin();
            const a = task();
            need(!a.mission && !active(a), '仅可归组未运行的历史任务');
            attach(t, a, q.mission, q.unit);
            break;
        }
        case 'memberProvider': {
            admin();
            if (!q.provider)
                delete t.memberProvider;
            else {
                need(c.providers.some((p) => p.id === q.provider), '该内核已不可用，请重新选择');
                t.memberProvider = q.provider;
            }
            break;
        }
        case 'plan': {
            admin();
            need(q.revision !== undefined, '请先核对当前计划');
            need(!q.mission || !archived.has(q.mission), '请先恢复主任务');
            for (const a of t.tasks)
                if ((!a.mission || !archived.has(a.mission)) &&
                    (!q.mission || (a.mission ?? 'legacy') === q.mission) &&
                    ['blocked', 'ready'].includes(a.phase))
                    a.approved = true;
            break;
        }
        case 'rename':
            admin();
            t.name = q.title ?? t.name;
            t.goal = q.text ?? t.goal;
            break;
        case 'limits':
            admin();
            t.limits = need(q.limits);
            break;
        case 'pause':
            admin();
            t.paused = !!q.flag;
            break;
        case 'stop':
            admin();
            t.paused = true;
            t.waits = [];
            for (const j of s.jobs)
                if (j.tid === t.id && j.phase === 'queued')
                    j.phase = 'cancelled';
            for (const a of t.tasks)
                if (!terminal(a) && a.phase !== 'unknown' && (!a.mission || !archived.has(a.mission)))
                    settle(s, t, a, 'cancelled', '团队已停止');
            break;
        case 'disband':
            admin();
            need(!t.tasks.some(active) && !s.jobs.some((j) => j.tid === t.id && j.phase === 'sent'), '请先停止正在执行的任务');
            s.teams = s.teams.filter((x) => x.id !== t.id);
            if (s.workflows)
                s.workflows.flows = s.workflows.flows.filter((f) => f.team !== t.id);
            s.jobs = s.jobs.filter((j) => j.tid !== t.id);
            break;
        case 'leader':
            admin();
            need(sid || t.mode !== 'auto', '请先切换到手动或协作模式');
            if (sid)
                worker(sid).level = 'manage';
            t.leader = sid;
            break;
        case 'autoApprovePlans':
            admin();
            need(q.revision !== undefined && q.flag !== undefined, '请先核对团队计划自动放行设置');
            need(!q.flag || t.mode !== 'manual', '手动模式不能自动放行团队计划');
            if (autoApproves(t) !== q.flag)
                t.planApprovalVersion = (t.planApprovalVersion ?? 0) + 1;
            t.autoApprovePlans = q.flag;
            break;
        case 'mode': {
            admin();
            const mode = need(q.mode);
            need(t.leader || mode !== 'auto', '自主模式需要负责人');
            if (mode !== t.mode) {
                delete t.autoApprovePlans;
                t.planApprovalVersion = (t.planApprovalVersion ?? 0) + 1;
            }
            t.mode = mode;
            if (t.mode === 'manual')
                for (const j of s.jobs)
                    if (j.tid === t.id && j.replyMode && j.phase === 'queued')
                        j.phase = 'cancelled';
            break;
        }
        case 'template':
            admin();
            s.templates.push({
                id: uid(),
                name: q.title ?? t.name,
                leader: t.members.findIndex((m) => m.sid === t.leader),
                roles: t.members.map(({ sid, wid, depth, ...r }) => r),
            });
            break;
        case 'member': {
            admin();
            const r = live(c, id());
            const old = t.members.find((m) => m.sid === sid);
            const level = q.level ?? old?.level ?? (r.wid === t.wid ? 'work' : 'read');
            if (old)
                need(old.wid === r.wid, '目录已改变，请移除原引用');
            if (old && level !== old.level)
                need(t.leader !== sid && !t.tasks.some((a) => (a.sid === sid || a.reviewer === sid) && !terminal(a)), '先转交负责人和未结束的任务');
            if (!old)
                need(t.members.length < limit(s, t, 'members'), '团队人数已满');
            const m = {
                sid,
                wid: r.wid,
                role: q.role ?? old?.role ?? r.title,
                level,
                instructions: q.instructions ?? old?.instructions ?? '',
                provider: r.provider,
                model: r.model,
                depth: old?.depth ?? 0,
            };
            if (old)
                Object.assign(old, m);
            else
                t.members.push(m);
            if (level === 'read') {
                t.waits = t.waits.filter((w) => w.sid !== sid);
                s.jobs = s.jobs.filter((j) => j.tid !== t.id || j.phase !== 'queued' || (j.sid !== sid && (!j.replyMode || j.from !== sid)));
            }
            break;
        }
        case 'remove':
            admin();
            member(t, id());
            need(t.leader !== sid && !t.tasks.some((a) => (a.sid === sid || a.reviewer === sid) && !terminal(a)), '先转交负责人和未结束的任务');
            t.members = t.members.filter((m) => m.sid !== sid);
            t.waits = t.waits.filter((w) => w.sid !== sid);
            s.jobs = s.jobs.filter((j) => j.tid !== t.id || !(j.sid === sid || j.from === sid) || j.phase !== 'queued');
            break;
        case 'task': {
            manage();
            if (sid)
                worker(sid);
            else
                need(owner && q.role && engines.some((k) => k === q.provider), '未指定执行者');
            if (q.review === 'agent') {
                need(q.reviewer && q.reviewer !== sid, '需要独立评审者');
                worker(need(q.reviewer));
            }
            if (q.review === 'check')
                need(q.proof, '请填写工具输出中必须包含的验收文本');
            if (!owner)
                need(t.mode !== 'manual' && !t.paused, '当前只允许用户派单');
            const a = {
                id: uid(),
                title: need(q.title),
                vacancy: sid
                    ? undefined
                    : { role: need(q.role), engine: need(engines.find((k) => k === q.provider)) },
                description: q.text ?? '',
                sid,
                review: q.review ?? 'self',
                reviewer: q.reviewer ?? '',
                deps: q.deps ?? [],
                files: q.files ?? [],
                priority: q.priority ?? 0,
                phase: 'ready',
                note: '',
                result: '',
                proof: '',
                approved: autoApproves(t) || (owner && !!q.flag),
                expect: q.proof ?? '',
                attempt: 0,
                hop: owner ? 0 : hop + 1,
                run: '',
                started: 0,
                created: Date.now(),
            };
            t.tasks.push(a);
            attach(t, a, q.mission, q.unit);
            need(!hasCycle(t.tasks), '依赖不能成环');
            refresh(s);
            return a.id;
        }
        case 'assign': {
            manage();
            need(owner || t.mode !== 'manual');
            const a = task();
            if (a.vacancy)
                admin();
            need(['blocked', 'ready', 'failed'].includes(a.phase), '已开始的任务不能改派');
            const reassigned = !!sid && sid !== a.sid;
            const changedDeps = q.deps && JSON.stringify(q.deps) !== JSON.stringify(a.deps);
            if (sid) {
                worker(sid);
                need(sid !== a.reviewer, '负责人不能自审');
                a.sid = sid;
                delete a.vacancy;
            }
            if (q.deps)
                a.deps = q.deps;
            need(!hasCycle(t.tasks), '依赖不能成环');
            if (reassigned || changedDeps)
                a.approved = (autoApproves(t) && (reassigned || a.approved)) || (owner && !!q.flag && a.approved);
            break;
        }
        case 'priority':
            admin();
            task().priority = q.priority ?? 0;
            break;
        case 'approve':
        case 'reject': {
            const a = task();
            if (a.phase === 'review') {
                need(owner || (a.review === 'agent' && a.reviewer === actor), '无验收权限');
                if (q.action === 'approve')
                    settle(s, t, a, 'done', q.text ?? '验收通过');
                else {
                    a.note = q.text ?? '验收驳回';
                    record(a);
                    a.run = a.proof = '';
                    a.description += '\n修改意见：' + (q.text ?? '请复核并修正');
                    a.result = '';
                    // Attempt 1 is the initial run. Gate automatic rework using the same
                    // budget as retry, while preserving an explicit owner's decision.
                    const automatic = autoApproves(t);
                    const exhausted = !owner && automatic && a.attempt > limit(s, t, 'retries');
                    a.approved = automatic && !exhausted;
                    if (exhausted)
                        settle(s, t, a, 'failed', '验收驳回，已达自动重试上限，请核对后手动重试');
                    else
                        settle(s, t, a, 'ready', '验收驳回');
                }
            }
            else {
                admin();
                need(['blocked', 'ready'].includes(a.phase), '任务状态已改变');
                if (q.action === 'approve')
                    a.approved = true;
                else {
                    // Declining a plan must not spend a model turn to report the refusal.
                    // Keep waits on unrelated work, dropping branches blocked by this refusal.
                    const blocked = downstream(t.tasks, a.id);
                    t.waits = t.waits
                        .map((w) => ({ ...w, ids: w.ids.filter((id) => !blocked.has(id)) }))
                        .filter((w) => w.ids.length);
                    settle(s, t, a, 'cancelled', '用户拒绝', false);
                }
            }
            break;
        }
        case 'report': {
            const a = task();
            need((owner || a.sid === actor) && active(a), '只能回报自己的运行任务');
            a.result = need(q.text);
            a.proof = '';
            if (q.flag)
                settle(s, t, a, 'failed', '执行失败');
            else
                a.note = '已回报，等待本轮结束';
            break;
        }
        case 'retry': {
            admin();
            const a = task();
            worker(a.sid);
            if (a.review === 'agent')
                worker(a.reviewer);
            need(['unknown', 'cancelled', 'failed'].includes(a.phase), '该任务无需重试');
            need(a.attempt <= limit(s, t, 'retries') || q.flag, '超过重试次数');
            if (!a.history?.some((h) => h.number === a.attempt))
                record(a);
            a.approved = true;
            a.result = '';
            a.proof = '';
            a.run = '';
            a.note = '';
            a.phase = 'ready';
            break;
        }
        case 'interrupt': {
            const a = task();
            need(owner || a.sid === actor, '仅允许停止自己的任务');
            need(!terminal(a), '任务已结束');
            settle(s, t, a, 'cancelled', '已取消');
            break;
        }
        case 'message': {
            if (q.task)
                task();
            const body = need(q.text);
            const next = owner ? 1 : hop + 1;
            if (sid) {
                need(owner || t.mode !== 'manual', '手动团队由用户唤醒');
                need(!t.paused, '团队已暂停');
                need(next <= limit(s, t, 'hops'), '自动消息已达到往返上限');
                const targets = sid === '*' ? t.members.filter((m) => m.level !== 'read' && m.sid !== actor) : [member(t, sid)];
                need(sid !== actor, '不能唤醒自己');
                if (sid === '*')
                    manage();
                const answering = inbox?.from === sid && !!inbox.replyMode;
                if (answering)
                    need(inbox.replyMode === 'request', '本轮已经答复过该成员');
                let replyMode;
                if (answering)
                    replyMode = 'receipt';
                else if (!owner && (run || sid !== '*'))
                    replyMode = canRequestReply(s, t, run) ? 'request' : 'notice';
                for (const m of targets) {
                    need(live(c, m.sid).wid === m.wid, '接收成员目录已改变');
                    notify(s, t, actor, m.sid, body, q.task, next, {
                        replyMode,
                        inReplyTo: answering ? inbox.id : undefined,
                    });
                }
                if (answering)
                    inbox.replyMode = 'answered';
            }
            message(t, actor, body, sid, q.task, next);
            break;
        }
        case 'wait': {
            need(!run || (inbox && !inbox.replyMode), '任务执行和答复期间不能挂起等待，请完成本轮工作');
            need(owner || hop < limit(s, t, 'hops'), '等待已达到自动唤醒上限');
            const target = owner ? id() : actor;
            requireLevel(member(t, target), 'chat');
            const ids = need(q.deps);
            need(ids.length);
            for (const x of ids)
                task(x);
            t.waits = t.waits.filter((w) => w.sid !== target);
            t.waits.push({ sid: target, ids, hop, any: !!q.flag, until: Date.now() + (q.minutes ?? 30) * 60000 });
            break;
        }
        default:
            throw Error('未知操作');
    }
    refresh(s);
    return t.id;
}
export function conflicts(t, a, u, b) {
    if (t.members.find((m) => m.sid === a.sid)?.wid !== u.members.find((m) => m.sid === b.sid)?.wid)
        return false;
    const norm = (s) => {
        const parts = s
            .replaceAll('\\', '/')
            .toLowerCase()
            .split('/')
            .filter((x) => x && x !== '.');
        if (parts.includes('..') || s.startsWith('/'))
            return '*';
        return parts.join('/') || '.';
    };
    return a.files.some((x) => b.files.some((y) => [norm(x), norm(y)].some((p, i, v) => p === '.' || p === '*' || (v[1 - i] + '/').startsWith(p + '/'))));
}
export function next(s, occupied) {
    const busy = s.teams.flatMap((t) => t.tasks.filter(active).map((a) => ({ t, a })));
    const sent = s.jobs.filter((j) => j.phase === 'sent');
    if (busy.length + sent.length >= s.limits.parallel)
        return;
    const locked = new Set([
        ...occupied,
        ...s.paused,
        ...(s.workflows?.holds.map((h) => h.sid) ?? []),
        ...busy.map((x) => x.a.sid),
        ...sent.map((j) => j.sid),
    ]);
    const queue = [];
    for (const t of s.teams) {
        if (t.paused ||
            busy.filter((x) => x.t === t).length + sent.filter((j) => j.tid === t.id).length >=
                limit(s, t, 'parallel'))
            continue;
        if ((t.limits.tokens && t.used >= t.limits.tokens) ||
            (s.limits.tokens && s.teams.reduce((n, u) => n + u.used, 0) >= s.limits.tokens))
            continue;
        for (const j of s.jobs)
            if (j.tid === t.id &&
                j.phase === 'queued' &&
                !locked.has(j.sid) &&
                !blockedBy(s, j.mid) &&
                (!j.mid || t.missions?.some((m) => m.id === j.mid && m.planning === j.id && !m.cancelRequested)))
                queue.push({ team: t, member: member(t, j.sid), job: j });
        for (const a of t.tasks)
            if (a.sid &&
                !a.vacancy &&
                a.phase === 'ready' &&
                a.approved &&
                !blockedBy(s, a.mission) &&
                !t.missions?.some((r) => r.id === a.mission && (r.hold || r.archived || r.accepted || r.dismissed)) &&
                !locked.has(a.sid) &&
                !busy.some((x) => conflicts(t, a, x.t, x.a)))
                queue.push({ team: t, member: member(t, a.sid), task: a });
    }
    return queue.sort((x, y) => (y.task?.priority ?? 0) - (x.task?.priority ?? 0) ||
        (x.task?.created ?? x.job.at) - (y.task?.created ?? y.job.at))[0];
}
//# sourceMappingURL=board.js.map