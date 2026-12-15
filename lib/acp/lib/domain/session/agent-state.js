/** A successful handshake proves protocol readiness. Only an explicit auth_required response requests login. */
export function deriveAcpAgentState(hostCompatible, result) {
    if (!hostCompatible)
        return 'incompatible';
    if (result === undefined)
        return 'saved-unverified';
    if (result.kind === 'error')
        return result.failureKind === 'auth_required' ? 'auth-required' : 'unavailable';
    return 'ready';
}
//# sourceMappingURL=agent-state.js.map