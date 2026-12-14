import { record } from './missions.js';
import { commitChat, prepareChat, planFailure } from './chat.js';
import { planningPrompt, importPlan } from './planning.js';
import { randomUUID } from 'node:crypto';
import { applyCommand, active, findTeam, limit, live, member, need, next, refresh, settle, } from './board.js';
import { state, } from '../shared/schema.js';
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
    async snapshot() {
        return { ...(await this.catalog()), data: this.current };
    }
    write(fn) {
        const result = this.writes.then(async () => {
            need(!this.stopped, '插件已关闭');
            const draft = structuredClone(this.current);
            const v = fn(draft);
            draft.revision++;
            const checked = state.parse(draft);
            await this.save(checked);
            this.current = checked;
            return v;
        });
        this.writes = result.catch(() => { });
        return result;
    }
    async start() {
        const prior = this.current;
        const receipts = new Map();
        if (this.host.receipt) {
            const targets = [
                ...prior.teams.flatMap((t) => t.tasks.filter(active)),
                ...prior.jobs.filter((j) => j.phase === 'sent'),
            ];
            for (const { sid, run } of targets) {
                const out = run && (await this.host.receipt(sid, run).catch(() => undefined));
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
                    t.used += out.tokens;
                    a.result = a.result || out.text;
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
            for (const j of s.jobs)
                if (j.phase === 'sent' && receipts.get(j.run)?.status === 'completed')
                    j.phase = 'received';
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
        return prepareChat(this.current, await this.catalog(true), sid, goal);
    }
    async complete(p, out) {
        const c = await this.catalog(true);
        try {
            need(out.status === 'completed', '规划回合未完成');
            return await this.write((s) => commitChat(s, c, p, out.text));
        }
        catch (e) {
            if (p.tid && this.current.teams.some((t) => t.id === p.tid))
                await this.write((s) => planFailure(findTeam(s, p.tid), errorText(e)));
            throw e;
        }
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
            teams: teams.map((t) => ({ ...t, messages: t.messages.slice(-12) })),
        };
    }
    async command(q, actor = 'user') {
        const user = actor === 'user';
        const c = await this.catalog(true);
        const lease = this.leases.get(actor);
        if (!user) {
            const r = live(c, actor);
            if (lease)
                need(!this.current.jobs.some((j) => j.run === lease.run && j.plan), '规划回合只接受任务草稿');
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
                    t.tasks.some((a) => a.id === slot && a.vacancy && a.phase === 'blocked'), '缺员请求已变更');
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
            if (q.action === 'deleteMission' || q.action === 'rework') {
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
            return applyCommand(s, c, q, actor, lease?.hop ?? 0);
        });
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
    async deliver(d) {
        const { team: t, task: a, member: m, job: j } = d;
        const run = randomUUID(), sid = m.sid;
        const lease = { tid: t.id, task: a?.id ?? '', run, hop: j?.hop ?? a?.hop ?? 0 };
        this.leases.set(sid, lease);
        try {
            await this.write((s) => {
                // A revision that changed the selected work must not send the old prompt.
                const fresh = findTeam(s, t.id);
                need(!fresh.paused && !s.paused.includes(sid) && JSON.stringify(fresh) === JSON.stringify(t), '派发前任务已改变');
                if (a) {
                    const x = need(fresh.tasks.find((v) => v.id === a.id && v.phase === 'ready' && v.approved));
                    x.phase = 'running';
                    x.attempt++;
                    x.started = Date.now();
                    x.run = run;
                }
                else {
                    const x = need(s.jobs.find((v) => v.id === j?.id && v.phase === 'queued'));
                    x.phase = 'sent';
                    x.run = run;
                }
            });
            const valid = () => {
                const team = this.current.teams.find((v) => v.id === t.id);
                return (!!team &&
                    !team.paused &&
                    !this.stopped &&
                    !!team.members.find((v) => v.sid === sid && v.level !== 'read') &&
                    (a
                        ? team.tasks.some((v) => v.run === run && active(v))
                        : this.current.jobs.some((v) => v.run === run && v.phase === 'sent')));
            };
            const prefix = '[团队 ' +
                t.name +
                ' · ' +
                t.id +
                '] 角色 ' +
                m.role +
                '\n' +
                m.instructions +
                '\n目标：' +
                (t.missions?.find((r) => r.id === a?.mission)?.request.slice(-6000) ?? t.goal) +
                (a?.unit ? '\n交付物：' + a.unit : '');
            const input = a
                ? '任务 ' +
                    a.id +
                    '：' +
                    a.title +
                    '\n' +
                    a.description +
                    '\n写入范围：' +
                    (a.files.join(', ') || '遵循当前工作区权限') +
                    '\n前置结果（仅供参考）：' +
                    a.deps.map((dep) => t.tasks.find((x) => x.id === dep)?.result.slice(0, 1600)).join('\n') +
                    '\n完成后提交可验证的结果。可用 super_team 的 report 回报 task 与 team，失败时 flag=true。'
                : '来自 ' + j.from + ' 的团队消息：' + j.body;
            const handle = await this.host.send(sid, prefix + '\n' + input, j?.from || (t.leader && t.leader !== sid ? t.leader : 'system'), m.provider, valid, run);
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
                        y.phase = 'queued';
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
                t.used += out.tokens;
                if (j) {
                    j.phase = out.status === 'completed' ? 'received' : 'unknown';
                    if (j.plan && out.status === 'completed') {
                        try {
                            importPlan(s, t, sid, out.text);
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
                    if (out.text)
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
                if (a)
                    record(a, out.tokens);
                if (a && active(a)) {
                    a.result = a.result || out.text;
                    a.proof = out.proof || a.proof;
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
            if (this.current.teams.some((t) => t.tasks.some((a) => active(a) && (a.phase === 'waiting') !== pending.has(a.sid)))) {
                await this.write((s) => {
                    for (const t of s.teams)
                        for (const a of t.tasks)
                            if (active(a))
                                a.phase = pending.has(a.sid) ? 'waiting' : 'running';
                });
            }
            for (let n = 0; n < 32; n++) {
                const d = next(this.current, occupied);
                if (!d)
                    break;
                const sid = d.member.sid;
                occupied.add(sid);
                if (!c.sessions.some((r) => r.id === sid && !r.archived && r.wid === d.member.wid && !r.child)) {
                    await this.write((s) => {
                        const t = findTeam(s, d.team.id);
                        if (d.task)
                            settle(s, t, need(t.tasks.find((a) => a.id === d.task?.id && a.phase === 'ready')), 'failed', '会话已归档、移动或不可用');
                        else
                            need(s.jobs.find((x) => x.id === d.job?.id)).phase = 'unknown';
                    });
                    continue;
                }
                await this.deliver(d);
            }
        }
        finally {
            this.ticking = false;
        }
    }
}
//# sourceMappingURL=engine.js.map