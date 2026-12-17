import { createHash, randomUUID } from 'node:crypto';
import { sessionPaused, } from '../shared/schema.js';
import { historical, missionsOf } from '../shared/missions.js';
import { blockedBy, projectPrefix } from '../shared/projects.js';
import { assignProject, applyProject, validateProjectGraph } from './projects.js';
import { assertExternal, manageIntake, syncIntake } from './intake.js';
import { addMission, rootOf } from './missions.js';
import { settle, need, findTeam, planApprovalVersion, live } from './board.js';
import { planningPrompt } from './planning.js';
export function logEvent(m, kind, text) {
    const events = (m.events ??= []);
    events.push({ kind, text: text.slice(0, 5000), at: Date.now() });
    if (events.length > 256)
        events.splice(0, events.length - 256);
}
function numberMissions(s, t) {
    assignProject(s, t);
    for (const m of t.missions ?? []) {
        if (m.code)
            continue;
        const prefix = s.projects?.items.find((p) => p.id === m.project)?.prefix ?? projectPrefix(s, t) ?? 'SAT';
        const counters = (s.counters ??= {});
        counters[prefix] = (counters[prefix] ?? 0) + 1;
        m.code = prefix + '-' + counters[prefix];
    }
}
// Applied in the same durable write as all legacy command/workflow paths.
export function normalizeDesk(s, previous) {
    const seenCodes = new Set();
    for (const t of s.teams)
        for (const m of t.missions ?? []) {
            if (!m.code)
                continue;
            need(!seenCodes.has(m.code), '重复需求编号');
            seenCodes.add(m.code);
            const [prefix, index] = m.code.split('-');
            if (prefix && index) {
                const counters = (s.counters ??= {});
                counters[prefix] = Math.max(counters[prefix] ?? 0, Number(index));
            }
        }
    const used = new Set(s.teams.map((t) => t.bot?.handle));
    const jobs = new Map(s.jobs.map((j) => [j.id, j]));
    for (const t of s.teams) {
        if (!t.bot) {
            const name = t.name
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 22);
            const base = /^[a-z].+/.test(name) && name !== 'team' ? name : 'bot-' + t.id.slice(0, 6);
            let handle = base;
            for (let i = 2; used.has(handle); i++)
                handle = base + '-' + i;
            used.add(handle);
            t.bot = { handle, bio: '', avatar: '', accepting: true };
        }
        const before = previous?.teams.find((x) => x.id === t.id);
        const priorMissions = new Map(before?.missions?.map((m) => [m.id, m]));
        for (const m of t.missions ?? []) {
            if (m.planning) {
                const job = jobs.get(m.planning);
                if (!job || !['queued', 'sent'].includes(job.phase)) {
                    logEvent(m, 'error', job?.phase === 'received' ? '计划未导入，请核对主控返回格式' : '规划中断，请核对原会话后再试');
                    delete m.planning;
                }
            }
            const old = priorMissions.get(m.id);
            if (old && !!old.accepted !== !!m.accepted)
                logEvent(m, 'review', m.accepted ? '已通过终验' : '重新打开');
            if (old && !!old.archived !== !!m.archived)
                logEvent(m, 'archive', m.archived ? '已归档' : '恢复归档');
        }
        numberMissions(s, t);
    }
    validateProjectGraph(s);
    syncIntake(s);
}
function unavailable(s, c, t) {
    const lead = c.sessions.find((r) => r.id === t.leader && !r.archived && !r.child && r.wid === t.wid);
    if (!lead || !t.members.some((m) => m.sid === t.leader && m.level === 'manage'))
        return '主控不可用';
    if (t.paused || sessionPaused(s, t.leader))
        return '已暂停执行';
    if (t.mode === 'manual')
        return '手动模式';
    return '';
}
function enqueue(s, c, t, m) {
    assertExternal(s, c, t, m);
    const reason = unavailable(s, c, t);
    need(!reason, reason);
    need(!m.accepted && !m.archived && !m.dismissed && !m.cancelRequested && !m.planning && m.pending, '请先核对待处理需求');
    const id = randomUUID();
    m.planning = id;
    delete m.draft;
    s.jobs.push({
        id,
        mid: m.id,
        plan: true,
        planApprovalVersion: m.external ? undefined : planApprovalVersion(t),
        tid: t.id,
        sid: t.leader,
        from: 'user',
        task: '',
        at: Date.now(),
        hop: 1,
        phase: 'queued',
        run: '',
        body: planningPrompt(t, m),
    });
    logEvent(m, 'plan', '已提交主控规划');
}
function create(s, t, text, external) {
    need(t.bot?.accepting, '主控已暂停接单');
    const m = rootOf(t, addMission(t, text));
    m.pending = text;
    if (external)
        m.external = external;
    logEvent(m, 'request', text);
    numberMissions(s, t);
    return m;
}
function supplement(m, text) {
    need(!m.accepted && !m.archived && !m.dismissed, '需求已关闭，请先重新打开');
    need(!m.planning, '主控正在规划，请稍后补充');
    need((m.pending?.length ?? 0) + text.length < 12000, '待处理内容过长，请先处理前一条');
    m.pending = [m.pending, text].filter(Boolean).join('\n');
    // Only append to the accepted brief once this supplement has passed review.
    // Dismissed external text must not leak into a later plan.
    logEvent(m, 'append', text);
}
export function dispatchExternal(s, _c, t, q) {
    if (q.kind === 'create')
        return create(s, t, q.text, q.ticketId);
    const m = rootOf(t, q.mission);
    need(!m.cancelRequested, '取消请求正在处理');
    need(m.external === q.ticketId, '来源不匹配');
    if (q.kind === 'cancel') {
        logEvent(m, 'cancel', '来源请求取消，请核对在途步骤');
        m.cancelRequested = true;
    }
    else
        supplement(m, q.text);
    return m;
}
export function runDesk(s, c, q) {
    if (q.action === 'address')
        return addressBot(s, c, q.sid, q.key, q.handle, q.text, q.tid);
    need(s.revision === q.revision, '数据已变化，请刷新后再试');
    if (q.action === 'project') {
        applyProject(s, q.value, c);
        return { ok: true, note: '已更新' };
    }
    if (q.action === 'intake')
        return manageIntake(s, c, q.value);
    const t = findTeam(s, q.tid);
    if (q.action === 'bot') {
        need(q.bot.handle !== 'team' && !s.teams.some((x) => x !== t && x.bot?.handle === q.bot.handle), 'Bot 别名已被占用');
        t.bot = q.bot;
        return { ok: true, note: '主控已更新' };
    }
    const m = q.action === 'create' ? create(s, t, q.text) : rootOf(t, q.mid);
    if (q.action === 'resolveCancel') {
        need(m.cancelRequested, '请求已处理');
        if (q.cancel) {
            const steps = t.tasks.filter((a) => a.mission === m.id);
            need(!steps.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)) &&
                !s.jobs.some((j) => j.mid === m.id && j.phase === 'sent'), '请先停止或核对运行中的步骤');
            for (const a of steps)
                if (a.phase !== 'done')
                    settle(s, t, a, 'cancelled', '已取消', false);
            for (const j of s.jobs)
                if (j.mid === m.id && j.phase === 'queued')
                    j.phase = 'cancelled';
            delete m.pending;
            delete m.planning;
            m.dismissed = true;
        }
        delete m.cancelRequested;
        logEvent(m, 'cancel', q.cancel ? '已取消需求' : '保留原需求');
        return { ok: true, id: m.id, note: q.cancel ? '已取消需求' : '保留原需求' };
    }
    if (q.action === 'dismiss') {
        need(!m.planning && m.pending, '当前没有待处理请求');
        delete m.pending;
        delete m.draft;
        m.dismissed = !t.tasks.some((x) => x.mission === m.id);
        logEvent(m, 'dismiss', '已忽略本次请求');
    }
    else if (q.action === 'create' && q.draft)
        m.draft = true;
    else {
        if (q.action === 'append') {
            need(!m.pending, '请先处理待确认内容');
            supplement(m, q.text);
        }
        enqueue(s, c, t, m);
    }
    return {
        ok: true,
        id: m.id,
        note: m.code + ' · ' + (m.planning ? '已提交主控规划' : m.draft ? '已存入待办' : '已忽略'),
    };
}
export function addressBot(s, c, sid, key, handle, text, tid) {
    live(c, sid);
    need(key && key.length <= 256 && text.trim() && text.length <= 5000, '请填写 1–5000 字的需求');
    const seen = s.botReceipts?.find((x) => x.key === key && x.sid === sid);
    const fingerprint = createHash('sha256')
        .update(JSON.stringify([handle, tid, text]))
        .digest('hex');
    if (seen) {
        need(seen.fingerprint === fingerprint, '同一消息不能更换内容或目标');
        return { ok: true, note: seen.note, id: seen.tid };
    }
    const t = need(s.teams.find((t) => t.bot?.handle === handle && (!tid || tid === t.id)), '主控已变更，请重新选择');
    const match = /^([a-z][a-z0-9]{1,7}-\d+)(?=[\s：:]|$)[\s：:]*([\s\S]*)$/i.exec(text.trim());
    let note;
    if (match) {
        const m = need(missionsOf(t).find((x) => x.code === match[1].toUpperCase()), '未找到本团队的需求编号');
        const rest = match[2].trim();
        if (!rest || /^(进度|状态|查询|进度怎么样了?)[?？。]?$/.test(rest)) {
            note = m.code + ' · ' + m.status + ' · 已交付 ' + m.done + '/' + m.units.length;
        }
        else
            note = runDesk(s, c, { action: 'append', tid: t.id, mid: m.id, revision: s.revision, text: rest }).note;
    }
    else
        note = runDesk(s, c, { action: 'create', tid: t.id, revision: s.revision, text: text.trim() }).note;
    const receipts = (s.botReceipts ??= []);
    receipts.push({ sid, key, tid: t.id, note, fingerprint });
    if (receipts.length > 512)
        receipts.shift();
    return { ok: true, note, id: t.id };
}
// The native @ picker never needs mission titles, message history or keys.
export function directory({ data, sessions, ...catalog }) {
    const providers = new Map(sessions.map((r) => [r.id, r.provider]));
    return data.teams.flatMap((t) => t.bot && t.leader
        ? [
            {
                id: t.id,
                leader: t.leader,
                name: t.name,
                bio: t.bot.bio,
                avatar: t.bot.avatar,
                handle: t.bot.handle,
                provider: providers.get(t.leader) ?? '',
                reason: unavailable(data, { ...catalog, sessions }, t) || (!t.bot.accepting ? '已暂停接单' : ''),
            },
        ]
        : []);
}
export function projectDesk(snapshot, now = Date.now()) {
    const { data: s, sessions } = snapshot;
    const rows = new Map(sessions.map((r) => [r.id, r]));
    const dto = { revision: s.revision, bots: [], cards: [], issues: [] };
    const routes = new Map(s.intake?.routes.map((r) => [r.id, r]));
    const sources = new Map(s.intake?.tickets.map((x) => [x.mission, routes.get(x.routeId)?.channel]));
    const errors = new Set(s.intake?.outbox
        .filter((x) => !routes.get(x.routeId)?.revoked && ['failed', 'unknown', 'blocked'].includes(x.state))
        .map((x) => x.mission));
    for (const t of s.teams) {
        const tid = t.id;
        const reason = unavailable(s, snapshot, t) || (!t.bot?.accepting ? '已暂停接单' : '');
        const pending = new Set(t.members.filter((m) => rows.get(m.sid)?.pending).map((m) => m.sid));
        const current = t.tasks.find((a) => a.phase === 'running');
        const planner = s.jobs.find((j) => j.plan && j.tid === tid && ['sent', 'queued'].includes(j.phase));
        if (t.bot)
            dto.bots.push({
                ...t.bot,
                tid,
                available: !reason,
                reason,
                activity: current
                    ? '执行 · ' + current.title
                    : planner
                        ? '正在规划'
                        : pending.size
                            ? '等待答复'
                            : rows.get(t.leader)?.running
                                ? '会话运行中'
                                : '',
                routes: Array.from(routes.values()).filter((r) => r.botId === tid && !r.paused && !r.revoked).length,
            });
        for (const m of missionsOf(t)) {
            const mid = m.id;
            const issue = (reason, task = '', sid = t.leader, at = m.created, taskTitle) => dto.issues.push({ tid, mid, task, taskTitle, sid, reason, at });
            const offset = dto.issues.length;
            const waiting = blockedBy(s, mid);
            const deliveredLegacy = mid === historical && m.ready;
            const closed = m.archived || m.accepted || m.dismissed || deliveredLegacy;
            let at = m.events?.at(-1)?.at ?? m.created, tokens = 0;
            let activity = waiting || (m.planning ? '主控规划中' : '');
            for (const a of m.steps) {
                at = Math.max(at, a.created, a.started, a.history?.at(-1)?.ended ?? 0);
                for (const h of a.history ?? [])
                    tokens += h.tokens;
                if (closed)
                    continue;
                const row = rows.get(a.routed ?? a.sid);
                const stalled = a.phase === 'running' && row && !row.running && !row.pending && now - a.started > 1200000;
                const why = a.vacancy
                    ? '待补员'
                    : a.phase === 'unknown'
                        ? '结果需核对'
                        : a.phase === 'failed'
                            ? '执行失败'
                            : a.phase === 'waiting'
                                ? '等待答复'
                                : a.phase === 'review' && a.review !== 'agent'
                                    ? '待验收'
                                    : stalled
                                        ? '长时间空闲，请核对进度'
                                        : !a.approved && ['ready', 'blocked'].includes(a.phase)
                                            ? '待批准计划'
                                            : '';
                if (why) {
                    if (a.phase === 'waiting')
                        pending.delete(a.sid);
                    issue(why, a.id, a.routed ?? a.sid, a.history?.at(-1)?.ended || a.started || a.created, a.title);
                }
                if (!activity && ['running', 'waiting', 'review'].includes(a.phase))
                    activity = a.title;
            }
            if (!closed) {
                const job = m.planning && s.jobs.find((x) => x.id === m.planning);
                if (job && job.phase === 'sent' && rows.get(job.routed ?? job.sid)?.pending) {
                    issue('等待答复', '', job.routed ?? job.sid, job.at);
                    pending.delete(job.sid);
                }
                if (m.cancelRequested)
                    issue('来源请求取消');
                if (m.pending && !m.planning && !m.draft)
                    issue(m.events?.at(-1)?.kind === 'error' ? '规划需核对' : '待确认需求');
                else if (m.hold)
                    issue('待确认范围');
                else if (m.status === '待终验')
                    issue('待终验');
                if (waiting.includes('需处理'))
                    issue(waiting);
                if (!m.draft && reason === '主控不可用')
                    issue(reason);
            }
            const why = dto.issues[offset]?.reason ?? '';
            if (!activity && m.planning)
                activity = waiting || '正在规划';
            if (!activity && m.steps.length && !closed)
                activity = m.steps.find((a) => a.phase === 'ready')?.title ?? '';
            const group = m.archived || m.dismissed
                ? 'archived'
                : m.accepted || deliveredLegacy
                    ? 'done'
                    : why
                        ? 'attention'
                        : m.planning || m.steps.some((a) => ['running', 'review', 'done'].includes(a.phase))
                            ? 'running'
                            : 'todo';
            dto.cards.push({
                tid,
                mid,
                code: m.code ?? '',
                title: m.title,
                project: s.projects?.items.find((p) => p.id === m.project)?.name ?? '',
                source: sources.get(mid) ?? (m.external ? '外部' : 'DSH'),
                created: m.created,
                at: m.acceptedAt ?? at,
                done: m.done,
                total: m.units.length,
                status: m.status,
                group,
                reason: why,
                activity: activity || (why ? '' : m.status),
                pending: !!m.pending,
                deliveryError: errors.has(mid),
                tokens,
            });
        }
        for (const sid of pending)
            dto.issues.push({ tid, mid: '', task: '', sid, reason: '会话等待答复', at: 0 });
    }
    // Several teams can share a native DSH session. A question with a known
    // task takes precedence over every team's generic session reminder.
    const claimed = new Set(dto.issues.filter((i) => i.mid && i.reason === '等待答复').map((i) => i.sid));
    dto.issues = dto.issues.filter((i) => {
        if (i.mid)
            return true;
        if (claimed.has(i.sid))
            return false;
        claimed.add(i.sid);
        return true;
    });
    return dto;
}
//# sourceMappingURL=desk.js.map