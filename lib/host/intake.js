import { createHash } from 'node:crypto';
// Compatibility only. Older Cordis plugins can finish loading without gaining
// access to the internal message path or draining previously queued receipts.
async function retired() {
    throw Error('外部接入已停用。请在 DSH 会话输入框中按 @ 选择主控并发送消息。');
}
export const retiredInbox = Object.freeze({
    version: 1,
    listBots: async () => [],
    poll: async () => null,
    accept: retired,
    append: retired,
    requestCancel: retired,
    getStatus: retired,
    ack: retired,
});
// Previously accepted external drafts still require explicit review and an
// unchanged destination. Never migrate their content into a private session.
export function assertExternal(s, c, team, m) {
    if (!m.external)
        return;
    const ticket = s.intake?.tickets.find((t) => t.id === m.external && t.mission === m.id && t.botId === team.id);
    const route = s.intake?.routes.find((r) => r.id === ticket?.routeId && r.botId === team.id && !r.revoked);
    const leader = c.sessions.find((x) => x.id === team.leader && x.wid === team.wid && !x.archived && !x.child);
    if (!route ||
        !leader ||
        route.target !==
            createHash('sha256')
                .update(JSON.stringify([team.id, team.wid, team.leader, leader.provider, leader.model]))
                .digest('hex'))
        throw Error('历史工单来源或目标不可用，请核对原会话');
}
// Keep transport history on disk, outside the UI and host integration APIs.
export function publicState(s) {
    const { intake: _, ...view } = s;
    return view;
}
//# sourceMappingURL=intake.js.map