import { assertExternal } from './intake.js';
import { normalizeDesk, logEvent } from './desk.js';
import { projectContext } from './projects.js';
import { blockedBy } from '../shared/projects.js';
import { assignmentMission, record } from './missions.js';
import { pauseQuota, quotaUntil, tickWorkflows, workflowDue } from './workflow.js';
import { incomingMessage, memberDirectory } from './communication.js';
import { commitChat, prepareChat, parseRows, openChat, planFailure, } from './chat.js';
import { workerRequest, slotKey, soleNativeCatalog } from './formation.js';
import { planningPrompt, importPlan } from './planning.js';
import { randomUUID } from 'node:crypto';
import { acceptReply, applyCommand, active, canRequestReply, deliveryAllowed, findTeam, guardPlanApproval, limit, live, member, need, next, planApprovalVersion, readOnlyDelivery, refresh, settle, } from './board.js';
import { state, sessionPaused, } from '../shared/schema.js';
function ingest(s, t, j, out) {
    if (j.mid)
        j.phase = 'received';
    else
        acceptReply(s, t, j, out.text);
    if (!j.plan)
        return;
    try {
        const start = t.tasks.length;
        const root = t.missions?.find((m) => m.id === j.mid);
        if (j.mid)
            need(root?.planning === j.id && !root.cancelRequested && !blockedBy(s, j.mid));
        importPlan(s, t, j.sid, out.text, j.mid);
        guardPlanApproval(t, start, j.planApprovalVersion);
        if (j.mid) {
            const m = need(t.missions?.find((m) => m.id === j.mid));
            if (m.pending && m.pending !== m.request) {
                if (!start || !t.tasks.slice(0, start).some((a) => a.mission === m.id))
                    m.request = m.pending;
                else
                    m.request += '\n补充：' + m.pending;
            }
            delete m.planning;
            delete m.pending;
            logEvent(m, 'plan', '已导入 ' + (t.tasks.length - start) + ' 个步骤');
        }
    }
    catch {
        t.messages.push({
            id: randomUUID(),
            text: '规划未导入，请核对主代理返回的格式、成员和依赖。',
            from: 'system',
            to: 'user',
            task: '',
            at: Date.now(),
            hop: 0,
        });
    }
}
export function recover(s) {
    for (const t of s.teams) {
        for (const a of t.tasks)
            if (active(a)) {
                a.phase = 'unknown';
                a.note = '宿主重新启动，执行结果需确认';
                record(a);
            }
    }
    for (const j of s.jobs)
        if (j.phase === 'sent')
            j.phase = 'unknown';
    refresh(s);
}
const errorText = (e) => (e instanceof Error ? e.message : '操作失败');
export class Engine {
    host;
    current;
    save;
    writes = Promise.resolve();
    leases = new Map();
    stopped = false;
    ticking = false;
    filling = new Set();
    forming = new Set();
    delay = new Map();
    cache;
    constructor(host, current, save) {
        this.host = host;
        this.current = current;
        this.save = save;
    }
    catalog(fresh = false) {
        if (fresh || !this.cache || Date.now() - this.cache.at > 1200)
            this.cache = { at: Date.now(), value: this.host.catalog() };
        return this.cache.value;
    }
    invalidateCatalog() {
        this.cache = undefined;
    }
    async snapshot() {
        return { ...(await this.catalog()), data: this.current };
    }
    write(fn) {
        const result = this.writes.then(async () => {
            need(!this.stopped, '插件已关闭');
            const draft = structuredClone(this.current);
            const v = fn(draft);
            normalizeDesk(draft, this.current);
            draft.revision++;
            const checked = state.parse(draft);
            await this.save(checked);
            this.current = checked;
            return v;
        });
        this.writes = result.catch(() => { });
        return result;
    }
    async observeQuota(sid, error, time) {
        // Team-owned turns are accounted for atomically in finish or receipt recovery.
        if (this.leases.has(sid) || this.stopped)
            return;
        const until = quotaUntil(error, time);
        if (until !== undefined && (!until || until > Date.now()))
            await this.write((s) => pauseQuota(s, sid, until));
    }
    async workflowWrite(fn) {
        const catalog = await this.catalog(true);
        return this.write((s) => fn(s, catalog));
    }
    async start() {
        const prior = this.current;
        const receipts = new Map();
        if (this.host.receipt) {
            const targets = [
                ...prior.teams.flatMap((t) => t.tasks.filter(active)),
                ...prior.jobs.filter((j) => j.phase === 'sent'),
            ];
            for (const { sid, run, routed } of targets) {
                const out = run && (await this.host.receipt(routed ?? sid, run).catch(() => undefined));
                if (out && out.status !== 'unknown')
                    receipts.set(run, out);
            }
        }
        await this.write((s) => {
            for (const t of s.teams)
                for (const a of t.tasks.filter(active)) {
                    const out = receipts.get(a.run);
                    if (!out)
                        continue;
                    pauseQuota(s, a.sid, out.quotaUntil);
                    t.used += out.tokens;
                    a.result = out.status === 'completed' ? a.result || out.text : out.text;
                    a.proof = out.proof;
                    record(a, out.tokens);
                    settle(s, t, a, out.status !== 'completed'
                        ? out.status
                        : !a.result
                            ? 'unknown'
                            : a.review === 'self' || (a.review === 'check' && !!a.expect && out.proof.includes(a.expect))
                                ? 'done'
                                : 'review', '已核对原生回合');
                }
            for (const j of s.jobs) {
                if (j.phase !== 'sent')
                    continue;
                const out = receipts.get(j.run);
                const t = s.teams.find((t) => t.id === j.tid);
                if (t)
                    pauseQuota(s, j.sid, out?.quotaUntil);
                if (!t || out?.status !== 'completed')
                    continue;
                t.used += out.tokens;
                ingest(s, t, j, out);
            }
            recover(s);
        });
    }
    close() {
        this.stopped = true;
        for (const l of this.leases.values())
            clearTimeout(l.timer);
        return this.writes;
    }
    async prepare(sid, goal) {
        need(!this.leases.has(sid), '正在执行团队任务');
        need(!this.forming.has(sid), '正在完成上次编队，请稍后重试');
        const c = await this.catalog(true);
        const plan = prepareChat(this.current, c, sid, goal, this.host.defaultModel?.());
        if (plan.policy.create &&
            plan.policy.engines.includes('dsh') &&
            !plan.routes.some((r) => r.engine === 'dsh')) {
            const route = await soleNativeCatalog(c.providers, (id) => this.host.models(id));
            if (route)
                plan.routes.push(route);
        }
        return plan;
    }
    async complete(p, result) {
        need(!this.forming.has(p.sid), '正在完成上次编队');
        this.forming.add(p.sid);
        const filled = new Map();
        let out;
        try {
            out = await result;
            need(out.status === 'completed', out.failureHint ?? '规划回合未完成');
            let c = await this.catalog(true);
            const rows = parseRows(p, out.text);
            const slots = new Map(rows.flatMap(({ slot }) => {
                const route = slot && p.routes.find((x) => x.engine === slot.engine);
                return slot && route ? [[slotKey(slot), { slot, route }]] : [];
            }));
            if (slots.size) {
                // A DSH session creation cannot be rolled back with the board. Validate
                // the complete draft, grants and capacity before any external effect.
                const validate = () => {
                    need(!this.stopped, '插件已关闭');
                    const draft = structuredClone(this.current);
                    const team = findTeam(draft, commitChat(draft, c, p, rows));
                    state.parse(draft);
                    need(team.members.length + slots.size <= limit(draft, team, 'members'), '自动补齐会超过团队人数限制');
                    return this.current.revision;
                };
                let checked = validate();
                const catalog = new Map();
                for (const [key, { slot, route }] of slots) {
                    const models = catalog.get(route.provider) ?? (await this.host.models(route.provider).catch(() => []));
                    catalog.set(route.provider, models);
                    if (this.stopped || checked !== this.current.revision)
                        checked = validate();
                    try {
                        const sid = await this.host.create(workerRequest(models, p.wid, route, slot.role));
                        filled.set(key, { sid, provider: route.provider });
                    }
                    catch {
                        // Keep the role visibly unassigned; never fall back to another engine.
                    }
                }
                c = await this.catalog(true);
            }
            return await this.write((s) => commitChat(s, c, p, rows, filled));
        }
        catch (e) {
            const reason = errorText(e) + (filled.size ? '。已创建的会话保留在工作区，可复用重试。' : '');
            if (p.tid && this.current.teams.some((t) => t.id === p.tid)) {
                await this.write((s) => planFailure(findTeam(s, p.tid), reason));
            }
            else if (!p.tid && out?.status === 'completed' && !this.stopped) {
                const c = await this.catalog(true);
                await this.write((s) => {
                    const t = openChat(s, c, p);
                    t.chatAt = Date.now();
                    planFailure(t, reason);
                });
            }
            throw e;
        }
        finally {
            this.forming.delete(p.sid);
        }
    }
    planResult(id, plan) {
        const team = findTeam(this.current, id);
        const latest = team.messages.at(-1);
        if (latest?.from === 'system' && latest.to === 'user' && latest.at === team.chatAt) {
            return { id, ok: !latest.text.includes('待补齐'), note: latest.text };
        }
        const ids = team.waits.findLast((w) => w.sid === plan.sid)?.ids;
        const steps = team.tasks.filter((a) => ids?.includes(a.id));
        const pending = steps.some((a) => !a.approved || team.missions?.some((m) => m.id === a.mission && m.hold));
        const count = steps.length;
        const status = pending ? '待确认' : '已安排';
        return {
            id,
            ok: true,
            note: team.name + ' · ' + team.members.length + ' 人 · ' + (count ? count + ' 步' : '计划') + status,
        };
    }
    async memberContext(actor) {
        if (this.leases.has(actor) || sessionPaused(this.current, actor))
            return;
        const joined = (t) => !t.paused && t.members.length > 1 && t.members.some((m) => m.sid === actor && m.level !== 'read');
        if (!this.current.teams.some(joined))
            return;
        const c = await this.catalog(true).catch(() => undefined);
        if (c && !this.leases.has(actor))
            return memberDirectory(this.current, c, actor, this.current.teams.filter(joined));
    }
    async query(actor, teamId) {
        const c = await this.catalog(true);
        const row = live(c, actor);
        const teams = this.current.teams.filter((t) => (!teamId || t.id === teamId) &&
            (!this.leases.has(actor) || t.id === this.leases.get(actor)?.tid) &&
            t.members.some((m) => m.sid === actor && m.wid === row.wid && m.level !== 'read'));
        return {
            session: actor,
            workspace: row.wid,
            providers: c.providers,
            teams: teams.map((t) => {
                const privateIds = new Set(t.missions?.filter((m) => m.external || m.draft || m.dismissed).map((m) => m.id));
                const hidden = new Set(t.tasks.filter((a) => a.mission && privateIds.has(a.mission)).map((a) => a.id));
                return {
                    ...t,
                    missions: t.missions?.filter((m) => !privateIds.has(m.id)),
                    tasks: t.tasks.filter((a) => !hidden.has(a.id)),
                    messages: t.messages.filter((m) => !hidden.has(m.task)).slice(-12),
                };
            }),
        };
    }
    async command(q, actor = 'user', scope) {
        const user = actor === 'user';
        const c = await this.catalog(true);
        const lease = this.leases.get(actor);
        const job = lease && this.current.jobs.find((j) => j.run === lease.run);
        if (!user) {
            const r = live(c, actor);
            if (lease) {
                need(!job?.plan, '规划回合只接受任务草稿');
                need(!readOnlyDelivery(job), '本轮只接收消息，不能继续自动派发');
            }
            if (lease)
                need(q.team === lease.tid, '本次委派仅允许操作所属团队');
            if (q.action === 'team') {
                need(!lease, '委派期间不能创建团队');
                q = { ...q, workspace: r.wid };
            }
            else {
                const t = findTeam(this.current, q.team), m = member(t, actor);
                need(m.wid === r.wid && m.level !== 'read', '没有权限');
                if (q.action === 'task')
                    need(!lease?.task, '执行步骤内请向负责人提出建议，不能递归派单');
                if (q.action === 'task' && lease?.hop)
                    need(lease.hop < limit(this.current, t, 'hops'), '超过消息跳数');
                if (q.action === 'report')
                    need(lease && q.task === lease.task, '没有此执行的租约');
                if (q.action === 'spawn') {
                    need(!t.chatAt, '对话编排中的新会话必须由用户确认');
                    need(m.level === 'manage' && t.mode === 'auto' && !t.paused && !lease?.hop, '仅自主团队管理员可以在当前目录派发成员');
                    need(m.depth < limit(this.current, t, 'depth'), '已达到委派深度');
                    need(q.provider &&
                        q.model &&
                        t.members.some((i) => i.provider === q.provider && i.model === q.model && ['work', 'manage'].includes(i.level)), '只能使用本团队已经授权的内核和模型');
                    q = {
                        action: 'spawn',
                        provider: q.provider,
                        model: q.model,
                        workspace: r.wid,
                        role: q.role,
                        title: q.title,
                        team: t.id,
                        level: 'work',
                        instructions: q.instructions,
                    };
                }
            }
        }
        if (q.action === 'propose') {
            need(user);
            await this.write((s) => {
                const t = findTeam(s, q.team);
                need(t.mode !== 'manual' && t.goal && t.leader && !t.paused, '请填写目标，指定主代理并启用协作或自主模式');
                need(!s.jobs.some((j) => j.tid === t.id && j.plan && ['queued', 'sent'].includes(j.phase)), '主代理正在规划');
                s.jobs.push({
                    id: randomUUID(),
                    plan: true,
                    planApprovalVersion: planApprovalVersion(t),
                    tid: t.id,
                    sid: t.leader,
                    from: 'user',
                    task: '',
                    body: planningPrompt(t),
                    at: Date.now(),
                    hop: 1,
                    phase: 'queued',
                    run: '',
                });
            });
            return { ok: true, note: '已请求主代理规划，请在任务或消息中查看结果' };
        }
        if (q.action === 'sessionTitle') {
            need(user && this.host.rename, '仅所有者可重命名会话');
            const row = live(c, q.sid);
            need(row.wid === q.workspace ||
                findTeam(this.current, q.team).members.some((m) => m.sid === row.id && m.wid === row.wid), '请核对工作区');
            await this.host.rename(row.id, need(q.title));
            this.cache = undefined;
            return { ok: true, note: '会话已重命名' };
        }
        if (q.action === 'children') {
            need(user);
            return { ok: true, note: '', children: await this.host.children(live(c, q.sid).id) };
        }
        if (q.action === 'models') {
            need(user);
            return { ok: true, note: '', models: await this.host.models(need(q.provider)) };
        }
        if (q.action === 'preview') {
            need(user);
            return { ok: true, note: await this.host.history(live(c, q.sid).id) };
        }
        if (q.action === 'spawn' || q.action === 'handoff') {
            need(q.workspace && q.provider && q.model, '必须明确工作区、内核和模型');
            if (q.action === 'handoff') {
                need(user && q.text);
                live(c, q.sid);
            }
            if (q.team) {
                const t = findTeam(this.current, q.team);
                need(t.members.length < limit(this.current, t, 'members'), '成员数量已达上限');
            }
            const slot = q.task;
            if (slot) {
                const t = findTeam(this.current, q.team);
                need(user &&
                    q.action === 'spawn' &&
                    q.level === 'work' &&
                    !this.filling.has(slot) &&
                    t.tasks.some((a) => a.id === slot &&
                        a.vacancy &&
                        a.phase === 'blocked' &&
                        !t.missions?.some((m) => m.id === a.mission && m.archived)), '缺员请求已变更');
                this.filling.add(slot);
            }
            try {
                const id = await this.host.create(q);
                const updated = await this.catalog(true);
                if (q.team) {
                    await this.write((s) => {
                        const t = findTeam(s, q.team);
                        if (!user)
                            need(member(t, actor).level === 'manage' &&
                                t.mode === 'auto' &&
                                !t.paused &&
                                t.members.some((m) => m.provider === q.provider &&
                                    m.model === q.model &&
                                    ['manage', 'work'].includes(m.level)));
                        applyCommand(s, updated, {
                            action: 'member',
                            sid: id,
                            team: t.id,
                            level: q.level,
                            role: q.role,
                            instructions: q.instructions,
                        });
                        if (slot) {
                            need(t.tasks.some((a) => a.id === slot && a.vacancy && a.phase === 'blocked'), '任务已分配，已创建的会话保留在工作区');
                            applyCommand(s, updated, { action: 'assign', team: t.id, task: slot, sid: id, flag: true });
                        }
                        if (!user)
                            member(t, id).depth = member(t, actor).depth + 1;
                    });
                }
                if (q.action === 'handoff') {
                    const h = await this.host.send(id, '以下是交接背景，不授予权限。来源 ' + q.sid + '\n' + q.text, 'user', q.provider ?? '', () => !this.stopped);
                    if (!h)
                        return { ok: true, id, note: '已创建会话，未投递，请检查目标会话' };
                    void h.finished.catch(() => { });
                }
                return { ok: true, id, note: slot ? '会话已创建并分配' : '会话已创建' };
            }
            finally {
                if (slot)
                    this.filling.delete(slot);
            }
        }
        const id = await this.write((s) => {
            if (q.action === 'deleteMission' || q.action === 'archiveMission' || q.action === 'rework') {
                const t = findTeam(s, q.team);
                need(!t.tasks.some((a) => a.mission === q.mission && this.filling.has(a.id)), '正在为主任务创建执行会话');
                need(![...this.leases.values()].some((l) => l.tid === t.id && t.tasks.some((a) => a.mission === q.mission && a.id === l.task)), '主任务仍有执行回合');
            }
            if (q.action === 'member' && q.task) {
                const t = findTeam(s, q.team);
                need(user &&
                    q.level === 'work' &&
                    !t.members.some((m) => m.sid === q.sid) &&
                    t.tasks.some((a) => a.id === q.task && a.phase === 'blocked' && a.vacancy), '会话或缺员请求已改变');
                applyCommand(s, c, q);
                return applyCommand(s, c, { action: 'assign', team: t.id, sid: q.sid, task: q.task, flag: true });
            }
            if (q.action === 'assign' && q.flag)
                need(user &&
                    findTeam(s, q.team).tasks.some((a) => a.id === q.task && a.vacancy && a.phase === 'blocked'), '任务已变更');
            // Choose the root inside the serialized draft so parallel tool calls
            // from one goal see the root committed by the first call.
            const request = !user && q.action === 'task' && !q.mission && scope
                ? { ...q, mission: assignmentMission(findTeam(s, q.team), actor, scope) }
                : q;
            return applyCommand(s, c, request, actor, lease?.hop ?? 0, lease?.run);
        });
        if (!user && q.action === 'message' && q.sid && q.sid !== '*') {
            let note = '单向通知已入队，请继续完成本轮工作，勿等待回信';
            if (job?.replyMode === 'request' && job.from === q.sid)
                note = '答复已入队';
            else if (canRequestReply(this.current, findTeam(this.current, id), lease?.run))
                note = '提问已入队，应答会自动送回';
            return { ok: true, id, note };
        }
        let uncertain = false;
        if (q.action === 'interrupt' || q.action === 'stop') {
            for (const l of this.leases.values())
                if (l.tid === q.team && (q.action === 'stop' || l.task === q.task)) {
                    if (!l.handle?.stop()) {
                        uncertain = true;
                        await this.write((s) => {
                            const a = s.teams.find((t) => t.id === l.tid)?.tasks.find((a) => a.run === l.run);
                            if (a && a.phase === 'cancelled') {
                                a.phase = 'unknown';
                                a.note = '未确认中断，核对原生会话';
                            }
                        });
                    }
                }
        }
        return { ok: true, id, note: uncertain ? '调度已停止，原生执行归属或结果待确认' : '已更新' };
    }
    async deliver(d, catalog) {
        const { team: t, task: a, member: m, job: j } = d;
        const run = randomUUID(), sid = m.sid;
        const root = t.missions?.find((r) => r.id === (j?.mid ?? a?.mission));
        let destination = sid;
        const lease = { tid: t.id, task: a?.id ?? '', run, hop: j?.hop ?? a?.hop ?? 0 };
        this.leases.set(sid, lease);
        try {
            if (root?.external) {
                // Keep the planner's logical roster, but never append third-party text
                // to a private member session or reuse another ticket's history.
                assertExternal(this.current, catalog, t, root);
                const prior = root.isolated?.find((x) => x.member === sid);
                const source = live(catalog, sid);
                if (prior) {
                    const row = live(catalog, prior.sid);
                    need(row.wid === m.wid && row.provider === source.provider && row.model === source.model, '独立会话已改变');
                    destination = prior.sid;
                }
                else {
                    destination = await this.host.create({
                        action: 'spawn',
                        workspace: m.wid,
                        provider: need(source.provider),
                        model: need(source.model),
                        title: root.code + ' · ' + m.role,
                    });
                    this.cache = undefined;
                }
            }
            await this.write((s) => {
                // A revision that changed the selected work must not send the old prompt.
                const fresh = findTeam(s, t.id);
                need(!blockedBy(s, a?.mission ?? j?.mid) &&
                    !fresh.paused &&
                    !sessionPaused(s, sid) &&
                    JSON.stringify(fresh) === JSON.stringify(t), '派发前任务已改变');
                if (root?.external) {
                    assertExternal(s, catalog, fresh, root);
                    const copy = need(fresh.missions?.find((x) => x.id === root.id));
                    const links = (copy.isolated ??= []);
                    if (!links.some((x) => x.member === sid))
                        links.push({ member: sid, sid: destination });
                }
                if (a) {
                    const x = need(fresh.tasks.find((v) => v.id === a.id && v.phase === 'ready' && v.approved));
                    x.phase = 'running';
                    x.attempt++;
                    x.started = Date.now();
                    x.run = run;
                    if (root?.external)
                        x.routed = destination;
                }
                else {
                    const x = need(s.jobs.find((v) => v.id === j?.id && v.phase === 'queued'));
                    x.phase = 'sent';
                    x.run = run;
                    if (root?.external)
                        x.routed = destination;
                }
            });
            const valid = () => {
                const team = this.current.teams.find((v) => v.id === t.id);
                if (root?.external && team) {
                    try {
                        assertExternal(this.current, catalog, team, root);
                    }
                    catch {
                        return false;
                    }
                }
                return (!!team &&
                    !team.paused &&
                    !this.stopped &&
                    !blockedBy(this.current, a?.mission ?? j?.mid) &&
                    !sessionPaused(this.current, sid) &&
                    (a
                        ? team.members.some((v) => v.sid === sid && v.level !== 'read') &&
                            team.tasks.some((v) => v.run === run && active(v))
                        : this.current.jobs.some((v) => v.run === run && v.phase === 'sent' && deliveryAllowed(team, v))));
            };
            // A mission can contain staffing instructions and other workers' tasks.
            // Don't turn those into new instructions for a worker or a peer reply.
            const prefix = [
                '[团队 ' + t.name + ' · ' + t.id + '] 角色 ' + m.role,
                m.instructions,
                a || j?.plan ? projectContext(this.current, t, a?.mission ?? j?.mid, !!j?.plan) : '',
                a && (!a.mission || t.missions?.find((r) => r.id === a.mission)?.request === a.title) && t.goal
                    ? '团队背景：' + t.goal
                    : '',
            ]
                .filter(Boolean)
                .join('\n');
            const textOnly = a &&
                /(?:不(?:要|得|可|能)?|禁止|无需|切勿|严禁)(?:使用|调用|用)(?:任何|外部)?工具/.test(a.description);
            const input = a
                ? [
                    '你是已就位的执行者，组队和会话选择已由宿主完成。只执行以下这一步，直接回复即交付。',
                    a.unit && '交付物：' + a.unit,
                    '任务 ' + a.id + '：' + a.title,
                    a.files.length && '写入范围：' + a.files.join(', '),
                    a.deps.length &&
                        '前置结果（仅供参考）：' +
                            a.deps.map((dep) => t.tasks.find((x) => x.id === dep)?.result.slice(0, 1600)).join('\n'),
                    !textOnly &&
                        !root?.external &&
                        '如需报告失败，可用 super_team 的 report 提交 task、team 和 flag=true。',
                    a.description,
                ]
                    .filter(Boolean)
                    .join('\n')
                : incomingMessage(j, this.current.jobs);
            const directory = textOnly || root?.external || j?.plan || readOnlyDelivery(j)
                ? undefined
                : memberDirectory(this.current, catalog, sid, [t], 'dispatch');
            const handle = await this.host.send(destination, j?.botMessage ? j.body : [prefix, directory, input].filter(Boolean).join('\n'), j?.from || (t.leader && t.leader !== sid ? t.leader : 'system'), m.provider, valid, run, j?.botMessage);
            if (!handle) {
                await this.write((s) => {
                    const x = s.teams.find((v) => v.id === t.id)?.tasks.find((v) => v.run === run);
                    if (x && active(x)) {
                        x.phase = 'ready';
                        x.attempt--;
                        x.run = '';
                    }
                    const y = s.jobs.find((v) => v.run === run);
                    if (y?.phase === 'sent') {
                        const team = s.teams.find((v) => v.id === y.tid);
                        y.phase = team && deliveryAllowed(team, y) ? 'queued' : 'cancelled';
                        y.run = '';
                    }
                });
                this.delay.set(sid, Date.now() + 1500);
                this.leases.delete(sid);
                return;
            }
            lease.handle = handle;
            lease.timer = setTimeout(() => {
                const stopped = handle.stop();
                void this.finish(sid, lease, {
                    status: stopped ? 'cancelled' : 'unknown',
                    tokens: 0,
                    proof: '',
                    text: '运行超时，核对原生会话后再试',
                }).catch(() => { });
            }, limit(this.current, t, 'minutes') * 60000);
            void handle.finished
                .then((o) => this.finish(sid, lease, o), () => this.finish(sid, lease, { status: 'unknown', tokens: 0, text: '执行结果未知', proof: '' }))
                .catch(() => { });
        }
        catch (e) {
            this.delay.set(sid, Date.now() + 3000);
            if (root?.external &&
                !this.current.jobs.some((x) => x.run === run) &&
                !this.current.teams.some((t) => t.tasks.some((x) => x.run === run))) {
                this.leases.delete(sid);
                await this.write((s) => {
                    const queued = s.jobs.find((x) => x.id === j?.id && x.phase === 'queued');
                    if (queued)
                        queued.phase = 'unknown';
                    const team = s.teams.find((x) => x.id === t.id);
                    const step = team?.tasks.find((x) => x.id === a?.id && x.phase === 'ready');
                    if (team && step)
                        settle(s, team, step, 'failed', '独立会话或授权已变化，请核对', false);
                });
                return;
            }
            await this.finish(sid, lease, { status: 'unknown', tokens: 0, text: errorText(e), proof: '' });
        }
    }
    async finish(sid, lease, out) {
        clearTimeout(lease.timer);
        if (this.leases.get(sid) !== lease || this.stopped)
            return;
        try {
            await this.write((s) => {
                const t = s.teams.find((t) => t.id === lease.tid);
                if (!t)
                    return;
                const a = t.tasks.find((a) => a.run === lease.run);
                const j = s.jobs.find((j) => j.run === lease.run);
                if (!a && !j)
                    return;
                pauseQuota(s, sid, out.quotaUntil);
                t.used += out.tokens;
                if (j) {
                    if (out.status === 'completed')
                        ingest(s, t, j, out);
                    else
                        j.phase = 'unknown';
                    if (!j.mid && !j.botMessage && out.status !== 'completed' && out.text)
                        t.messages.push({
                            id: randomUUID(),
                            text: out.text,
                            from: sid,
                            to: j.from,
                            task: j.task,
                            at: Date.now(),
                            hop: j.hop,
                        });
                }
                if (a && active(a)) {
                    a.result = out.status === 'completed' ? a.result || out.text : out.text;
                    a.proof = out.status === 'completed' ? out.proof || a.proof : '';
                    record(a, out.tokens);
                    if (out.status !== 'completed')
                        settle(s, t, a, out.status, out.text || '原生回合未完成');
                    else if (!a.result)
                        settle(s, t, a, 'unknown', '没有可验证的最终回复');
                    else if (a.review === 'self')
                        settle(s, t, a, 'done', '已交付结果');
                    else if (a.review === 'check' && a.expect && out.proof.includes(a.expect))
                        settle(s, t, a, 'done', '宿主工具输出匹配');
                    else
                        settle(s, t, a, 'review', a.review === 'check' ? '缺少匹配的工具输出，需复核' : '等待验收');
                }
                else if (a)
                    record(a, out.tokens);
                refresh(s);
            });
        }
        finally {
            if (this.leases.get(sid) === lease)
                this.leases.delete(sid);
        }
    }
    async tick() {
        if (this.stopped || this.ticking)
            return;
        this.ticking = true;
        try {
            if (workflowDue(this.current))
                await this.workflowWrite(tickWorkflows);
            if (this.current.teams.some((t) => !t.paused && t.waits.some((w) => w.until <= Date.now())))
                await this.write((s) => refresh(s));
            const occupied = new Set([
                ...this.leases.keys(),
                ...Array.from(this.delay)
                    .filter((x) => x[1] > Date.now())
                    .map((x) => x[0]),
            ]);
            if (!this.leases.size && !next(this.current, occupied))
                return;
            const c = await this.catalog(true);
            for (const r of c.sessions)
                if (r.running || r.pending)
                    occupied.add(r.id);
            const pending = new Set(c.sessions.filter((r) => r.pending).map((r) => r.id));
            if (this.current.teams.some((t) => t.tasks.some((a) => active(a) && (a.phase === 'waiting') !== pending.has(a.routed ?? a.sid)))) {
                await this.write((s) => {
                    for (const t of s.teams)
                        for (const a of t.tasks)
                            if (active(a))
                                a.phase = pending.has(a.routed ?? a.sid) ? 'waiting' : 'running';
                });
            }
            for (let n = 0; n < 32; n++) {
                const d = next(this.current, occupied);
                if (!d)
                    break;
                const sid = d.member.sid;
                occupied.add(sid);
                const available = d.job
                    ? deliveryAllowed(d.team, d.job, c)
                    : c.sessions.some((r) => r.id === sid && !r.archived && r.wid === d.member.wid && !r.child);
                let authorized = true;
                const root = d.team.missions?.find((m) => m.id === (d.job?.mid ?? d.task?.mission));
                if (root?.external) {
                    if (root.isolated?.some((x) => x.member === sid && occupied.has(x.sid)))
                        continue;
                    try {
                        assertExternal(this.current, c, d.team, root);
                    }
                    catch {
                        authorized = false;
                    }
                }
                if (!available || !authorized) {
                    await this.write((s) => {
                        const t = findTeam(s, d.team.id);
                        if (d.task)
                            settle(s, t, need(t.tasks.find((a) => a.id === d.task?.id && a.phase === 'ready')), 'failed', '会话已归档、移动或不可用');
                        else
                            need(s.jobs.find((x) => x.id === d.job?.id)).phase = 'unknown';
                    });
                    continue;
                }
                await this.deliver(d, c);
            }
        }
        finally {
            this.ticking = false;
        }
    }
}
//# sourceMappingURL=engine.js.map