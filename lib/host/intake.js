import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { intakeAction, intakeAck, intakeAppend, intakeCancel, intakeCreate, intakeSource, intakeStatus, } from '../shared/intake.js';
import { missionsOf } from '../shared/missions.js';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const denied = '来源或目标不可用，请核对授权和原话题';
function check(value, message = denied) {
    if (!value)
        throw Error(message);
}
function target(c, t) {
    const leader = c.sessions.find((x) => x.id === t.leader && x.wid === t.wid && !x.archived && !x.child);
    check(leader);
    return hash(JSON.stringify([t.id, t.wid, t.leader, leader.provider, leader.model]));
}
function same(a, b) {
    return (a.channel === b.channel &&
        a.tenant === b.tenant &&
        a.account === b.account &&
        a.kind === b.kind &&
        a.conversation === b.conversation &&
        a.sender === b.sender);
}
function authorize(s, c, token, event) {
    check(typeof token === 'string' && /^[0-9a-f]{64}$/.test(token));
    const digest = hash(token);
    const data = s.intake;
    const route = data?.routes.find((r) => r.digest === digest && !r.revoked);
    check(route && data);
    if (event)
        check(same(route, event) && (route.thread === undefined || route.thread === event.thread));
    const team = s.teams.find((t) => t.id === route.botId);
    check(team && route.target === target(c, team));
    return { route, data, team };
}
// Starting an external draft after revocation or rebinding would execute against
// a different authority than the one the operator reviewed at intake.
export function assertExternal(s, c, team, m) {
    if (!m.external)
        return;
    const ticket = s.intake?.tickets.find((t) => t.id === m.external && t.mission === m.id && t.botId === team.id);
    const route = s.intake?.routes.find((r) => r.id === ticket?.routeId && r.botId === team.id && !r.revoked);
    check(route && route.target === target(c, team));
}
// No bearer token persists. Redact the transport side of the records from the
// owner snapshot as well. The dispatch callback retains the reviewed request.
export function publicState(s) {
    if (!s.intake)
        return s;
    const { routes, tickets, outbox } = s.intake;
    return {
        ...s,
        intake: {
            routes: routes.map((r) => ({ ...r, digest: '', target: '' })),
            tickets: tickets.map((t) => ({ ...t, replyRef: '' })),
            receipts: [],
            outbox: outbox.map((o) => ({ ...o, lease: '' })),
        },
    };
}
function enqueue(data, t, kind, body) {
    const text = t.code + ' · ' + body;
    // Coalesce only statuses that have never been claimed by the adapter.
    if (kind === 'status') {
        const prev = data.outbox.findLast((o) => o.ticketId === t.id);
        if (prev && prev.kind === kind && prev.state === 'pending' && !prev.lease) {
            prev.text = text;
            prev.at = Date.now();
            return;
        }
    }
    data.outbox.push({
        id: randomUUID(),
        ticketId: t.id,
        botId: t.botId,
        mission: t.mission,
        routeId: t.routeId,
        kind,
        text,
        at: Date.now(),
        state: 'pending',
        lease: '',
        expires: 0,
    });
}
function stage(group) {
    if (!group)
        return '已移除';
    if (group.accepted)
        return '已完成';
    if (group.dismissed || group.archived)
        return '已关闭';
    if (group.cancelRequested)
        return '已申请取消';
    if (group.planning)
        return '规划中';
    if (group.draft || group.pending)
        return '待 DSH 确认';
    if (!group.steps.length)
        return '待规划';
    // Never forward titles, logs, free-form questions or model output.
    return group.status + ' · ' + group.done + '/' + group.units.length;
}
// Called in the same Engine.write as the originating task update. A crash
// after commit cannot lose either the assignment or its pending receipt.
export function syncIntake(s, now = Date.now()) {
    const data = s.intake;
    if (!data)
        return;
    const active = new Map(data.routes.filter((r) => !r.revoked).map((r) => [r.id, r]));
    const groups = new Map();
    for (const ticket of data.tickets) {
        if (!active.has(ticket.routeId))
            continue;
        let rows = groups.get(ticket.botId);
        if (!rows) {
            const team = s.teams.find((t) => t.id === ticket.botId);
            rows = new Map((team ? missionsOf(team) : []).map((g) => [g.id, g]));
            groups.set(ticket.botId, rows);
        }
        const group = rows.get(ticket.mission);
        const status = stage(group);
        if (status === ticket.status)
            continue;
        ticket.status = status;
        enqueue(data, ticket, 'status', status);
    }
    for (const d of data.outbox) {
        if (d.state === 'sent')
            continue;
        if (!active.has(d.routeId))
            d.state = 'blocked';
        else if (d.state === 'sending' && d.expires <= now)
            d.state = 'unknown';
    }
}
export function manageIntake(s, c, action) {
    const a = intakeAction.parse(action);
    const data = (s.intake ??= { routes: [], tickets: [], receipts: [], outbox: [] });
    const ok = (note) => ({ ok: true, note });
    if (a.action === 'connect') {
        const { action: _, ...source } = a;
        const team = s.teams.find((t) => t.id === a.botId);
        check(team);
        check(!data.routes.some((r) => !r.revoked &&
            r.botId === a.botId &&
            same(r, a) &&
            (!r.thread || !a.thread || r.thread === a.thread)), '该主控已有此来源授权，请先撤销重叠范围');
        const token = randomBytes(32).toString('hex');
        data.routes.push({
            ...source,
            id: randomUUID(),
            target: target(c, team),
            digest: hash(token),
            paused: false,
            revoked: false,
        });
        return { ...ok('已授权，仅本次显示接入密钥'), id: token };
    }
    if (a.action === 'pause' || a.action === 'revoke') {
        const r = data.routes.find((r) => r.id === a.id && !r.revoked);
        check(r);
        if (a.action === 'pause') {
            r.paused = a.paused;
            return ok(a.paused ? '已暂停新单' : '已恢复接单');
        }
        r.revoked = true;
        r.digest = '';
        return ok('已撤销授权并停止后续投递');
    }
    if (a.action === 'share') {
        const t = data.tickets.find((x) => x.id === a.id);
        check(t);
        const team = s.teams.find((x) => x.id === t.botId);
        check(team && data.routes.some((r) => r.id === t.routeId && !r.revoked && r.target === target(c, team)));
        check(team.missions?.find((m) => m.id === t.mission)?.accepted, '请在终验后分享摘要');
        enqueue(data, t, 'summary', a.text);
        return ok('已加入原话题回执队列');
    }
    const out = data.outbox.find((o) => o.id === a.id);
    check(out && data.routes.some((r) => r.id === out.routeId && !r.revoked));
    if (a.action === 'resolve') {
        check(out.state === 'unknown', '请刷新后重新核对投递状态');
        out.state = a.sent ? 'sent' : 'failed';
        return ok(a.sent ? '已确认送达' : '已确认未送达，可以重发');
    }
    check(out.state === 'failed', '仅明确失败的回执可重发');
    out.state = 'pending';
    return ok('已重新排队，只发送回执');
}
function findTicket(data, r, event) {
    const ticket = data.tickets.find((t) => t.routeId === r.id && t.thread === event.thread && (t.id === event.ref || t.code === event.ref));
    check(ticket);
    return ticket;
}
function receipt(t) {
    return { ticketId: t.id, code: t.code, status: t.status };
}
function nextDelivery(data, routeId) {
    // A failed or uncertain delivery blocks later replies for this ticket only.
    const waiting = new Set();
    for (const d of data.outbox) {
        if (d.routeId !== routeId || d.state === 'sent' || waiting.has(d.ticketId))
            continue;
        if (d.state === 'pending' || (d.state === 'sending' && d.expires <= Date.now()))
            return d;
        waiting.add(d.ticketId);
    }
}
// A connector may hold one token per bot. Picking a token alone is not
// evidence of an explicit mention. Prefer an exact topic for unaddressed
// events, then require one unambiguous route, including paused routes.
function verifyTarget(data, route, event) {
    if (event.targetBotId) {
        check(route.botId === event.targetBotId);
        return;
    }
    const matches = data.routes.filter((r) => !r.revoked && same(r, event) && (!r.thread || r.thread === event.thread));
    const exact = matches.filter((r) => r.thread === event.thread);
    const candidates = exact.length ? exact : matches;
    check(candidates.length === 1 && candidates[0] === route, '请明确点名一个已授权主控或核对原话题');
}
function accepting(team, route) {
    return !route.paused && !team.paused && team.bot?.accepting !== false;
}
export function createIntake(engine, dispatch) {
    async function apply(event) {
        const kind = 'replyRef' in event ? 'create' : 'text' in event ? 'append' : 'cancel';
        const { channel, tenant, account, kind: scope, conversation, thread, messageId, sender } = event;
        const key = hash(JSON.stringify([channel, tenant, account, scope, conversation, thread, messageId]));
        const text = 'text' in event ? event.text : '';
        const fingerprint = hash(JSON.stringify([kind, sender, text, 'ref' in event ? event.ref : event.replyRef]));
        return engine.workflowWrite((s, c) => {
            const { data, route, team } = authorize(s, c, event.token, event);
            const prior = data.receipts.find((r) => r.key === key);
            if (prior) {
                if ('targetBotId' in event && event.targetBotId)
                    check(event.targetBotId === route.botId);
                const ticket = findTicket(data, route, { thread, ref: prior.ticketId });
                check(prior.fingerprint === fingerprint, '同一消息不能更换动作或内容');
                return { ...receipt(ticket), state: 'duplicate' };
            }
            if ('replyRef' in event)
                verifyTarget(data, route, event);
            const previous = 'ref' in event ? findTicket(data, route, event) : undefined;
            if (!previous)
                check(accepting(team, route), '该主控暂不接单');
            else {
                const m = team.missions?.find((m) => m.id === previous.mission && m.external === previous.id);
                check(m && !m.dismissed && !m.accepted && !m.archived, '需求已关闭');
            }
            const ticketId = previous?.id ?? randomUUID();
            const result = dispatch(s, c, team, { kind, text, mission: previous?.mission, ticketId });
            check(!previous || previous.mission === result.id);
            const mission = team.missions?.find((m) => m.id === result.id);
            check(mission && mission.external === ticketId);
            const ticket = previous ?? {
                id: ticketId,
                routeId: route.id,
                botId: team.id,
                thread,
                mission: mission.id,
                code: result.code ?? mission.code ?? ticketId,
                replyRef: 'replyRef' in event ? event.replyRef : '',
                at: Date.now(),
                status: '',
            };
            if (!previous)
                data.tickets.push(ticket);
            data.receipts.push({ key, fingerprint, ticketId });
            syncIntake(s);
            return { ...receipt(ticket), state: 'accepted' };
        });
    }
    return Object.freeze({
        version: 1,
        async listBots(raw) {
            const event = intakeSource.parse(raw);
            const c = await engine.snapshot();
            const { route, team } = authorize(c.data, c, event.token, event);
            return [{ botId: team.id, handle: team.bot?.handle ?? '', accepting: accepting(team, route) }];
        },
        async accept(raw) {
            return apply(intakeCreate.parse(raw));
        },
        async append(raw) {
            return apply(intakeAppend.parse(raw));
        },
        async requestCancel(raw) {
            return apply(intakeCancel.parse(raw));
        },
        async getStatus(raw) {
            const event = intakeStatus.parse(raw);
            const c = await engine.snapshot();
            const { data, route } = authorize(c.data, c, event.token, event);
            return receipt(findTicket(data, route, event));
        },
        async poll(token) {
            const c = await engine.snapshot();
            const current = authorize(c.data, c, token);
            if (!nextDelivery(current.data, current.route.id))
                return null;
            return engine.workflowWrite((s, c) => {
                const { data, route } = authorize(s, c, token);
                const out = nextDelivery(data, route.id);
                if (!out || out.state !== 'pending')
                    return null;
                const ticket = data.tickets.find((t) => t.id === out.ticketId && t.routeId === route.id);
                check(ticket);
                out.lease = randomUUID();
                out.expires = Date.now() + 60_000;
                out.state = 'sending';
                return { deliveryId: out.id, lease: out.lease, replyRef: ticket.replyRef, text: out.text };
            });
        },
        async ack(raw) {
            const a = intakeAck.parse(raw);
            await engine.workflowWrite((s, c) => {
                const { data, route } = authorize(s, c, a.token);
                const out = data.outbox.find((d) => d.id === a.deliveryId && d.routeId === route.id && d.lease === a.lease);
                check(out);
                const state = a.state === 'duplicate' ? 'sent' : a.state === 'stale-route' ? 'blocked' : a.state;
                if (out.state === state)
                    return;
                check(out.state === 'sending' || out.state === 'unknown', '回执租约已失效');
                out.state = state;
            });
        },
    });
}
//# sourceMappingURL=intake.js.map