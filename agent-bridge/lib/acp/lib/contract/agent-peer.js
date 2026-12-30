const peers = {
    devin: { name: 'affogato', title: 'Devin Agent' },
    opencode: { name: 'OpenCode', title: undefined },
    claude: { name: '@agentclientprotocol/claude-agent-acp', title: 'Claude Agent' },
};
/** Compare the product identity reported by ACP initialize. Each operation checks its own capabilities. */
export function matchesAgentPeer(agent, info) {
    // The distinction between a suggested rule and an explicit Ask is version-specific.
    if (agent === 'claude' && info?.version !== '0.119.2' && info?.version !== '0.117.1')
        return false;
    const peer = peers[agent];
    return info?.name === peer.name && (peer.title === undefined || info.title === peer.title);
}
//# sourceMappingURL=agent-peer.js.map