import { acpRemoteFailure, badRequest } from "./errors.js";
import { SessionId } from '@deepseek-ai/dsh-session';
export class RemoteAccess {
    ctx;
    ownedSessionReadGate;
    constructor(ctx, ownedSessionReadGate) {
        this.ctx = ctx;
        this.ownedSessionReadGate = ownedSessionReadGate;
    }
    canManageSettings(principal) {
        return (principal === undefined ||
            this.ctx.get('remoteAccess')?.decide({ principal, action: 'settings/mutate', resources: [{ kind: 'global' }] })
                .kind === 'allow');
    }
    /** Global discovery carries only the sessions allowed for this actual Remote caller. */
    sessionActionAllowed(sessionId, principal, action) {
        if (!this.callerCanReadSession(sessionId))
            return false;
        if (principal === undefined)
            return true;
        const access = this.ctx.get('remoteAccess');
        return (access !== undefined &&
            'decide' in access &&
            typeof access.decide === 'function' &&
            access.decide({ principal, action, resources: [{ kind: 'session', id: SessionId(sessionId) }] }).kind === 'allow');
    }
    callerCanReadSession(sessionId) {
        // Direct in-process consumers have no Remote caller. Gateway compositions
        // always mount remoteAccess; an invoked method without it fails closed.
        if (this.ctx.invocation === undefined)
            return true;
        const access = this.ctx.get('remoteAccess');
        return (access !== undefined &&
            'allows' in access &&
            typeof access.allows === 'function' &&
            access.allows({ kind: 'session', id: SessionId(sessionId) }) === true);
    }
    /** Validate identity and ownership before touching either sidecar source. */
    async requireOwnedSessionAccess(sessionId) {
        if (!(await this.hasOwnedSessionAccess(sessionId)))
            throw acpRemoteFailure('user-rejected', 'ACP activity access is not authorized for this DSH session');
    }
    async hasOwnedSessionAccess(sessionId) {
        validateSessionId(sessionId);
        const access = this.ownedSessionReadGate;
        return access !== null && (await access(sessionId));
    }
}
export function validateSessionId(sessionId) {
    if (typeof sessionId !== 'string' ||
        !/^[A-Za-z0-9._-]{1,256}$/.test(sessionId) ||
        sessionId === '.' ||
        sessionId === '..')
        throw badRequest('ACP activity session id is invalid');
}
//# sourceMappingURL=access.js.map