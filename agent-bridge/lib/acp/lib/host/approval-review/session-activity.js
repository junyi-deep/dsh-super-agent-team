import { matchesAgentPeer } from "../../contract/agent-peer.js";
/** Owned by one adapter. A late cleanup can release only the exact attempt it started. */
export class SessionReviewActivity {
    changed;
    active = new Map();
    unavailable = new Set();
    historyRevisions = new Map();
    constructor(changed) {
        this.changed = changed;
    }
    start(sessionId, signal) {
        const token = Symbol();
        const attempts = this.active.get(sessionId) ?? new Set();
        const finish = (failure) => {
            signal.removeEventListener('abort', cancel);
            if (this.active.get(sessionId) !== attempts || !attempts.delete(token))
                return;
            if (!attempts.size)
                this.active.delete(sessionId);
            if (!signal.aborted) {
                if (failure)
                    this.unavailable.add(sessionId);
                else
                    this.unavailable.delete(sessionId);
            }
            this.changed(sessionId);
        };
        const cancel = () => finish();
        if (!signal.aborted) {
            attempts.add(token);
            this.active.set(sessionId, attempts);
            signal.addEventListener('abort', cancel, { once: true });
            this.changed(sessionId);
        }
        return { finish };
    }
    recorded(sessionId) {
        this.historyRevisions.set(sessionId, (this.historyRevisions.get(sessionId) ?? 0) + 1);
        this.changed(sessionId);
    }
    historyRevision(sessionId) {
        return this.historyRevisions.get(sessionId);
    }
    forget(sessionId) {
        this.historyRevisions.delete(sessionId);
        this.active.delete(sessionId);
        this.unavailable.delete(sessionId);
    }
    reset() {
        this.historyRevisions.clear();
        this.active.clear();
        this.unavailable.clear();
    }
    snapshot(sessionId, connection, actor, local, model, reviewerUnavailable, includeClaude = false) {
        if (!local)
            return { state: 'manual', reason: 'environment' };
        if (!actor)
            return { state: 'manual', reason: 'agent' };
        if (!matchesAgentPeer(actor, connection.peer))
            return { state: 'manual', reason: 'agent' };
        if (actor === 'claude' && !includeClaude)
            return { state: 'manual', reason: 'claude-opt-in' };
        if (actor === 'opencode' && !connection.originVerified)
            return { state: 'manual', reason: 'reconnect' };
        if (reviewerUnavailable || !model)
            return { state: 'model-unavailable' };
        if (this.active.has(sessionId))
            return { state: 'reviewing', model };
        if (this.unavailable.has(sessionId))
            return { state: 'model-unavailable' };
        return { state: 'ready', model };
    }
}
//# sourceMappingURL=session-activity.js.map