const peers = {
    devin: { name: 'affogato', title: 'Devin Agent' },
    opencode: { name: 'OpenCode', title: undefined },
};
/** Compare the product identity reported by ACP initialize. Each operation checks its own capabilities. */
export function matchesAgentPeer(agent, info) {
    const peer = peers[agent];
    return info?.name === peer.name && (peer.title === undefined || info.title === peer.title);
}
//# sourceMappingURL=agent-peer.js.map