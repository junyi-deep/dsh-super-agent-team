/** A small adapter around the durable sidecar methods. */
export class DispatchLedger {
    store;
    constructor(store) {
        this.store = store;
    }
    begin(record, interruptedDispatchKey) {
        return this.store.begin({ ...record, state: 'dispatch-uncertain' }, interruptedDispatchKey);
    }
    /** A new user turn can supersede a lost connection's guard, never its original input. */
    async interruptedBefore(sessionId, key, provider, next) {
        const previous = await this.store.read(sessionId, key);
        const proof = previous?.provenance;
        if (previous?.state !== 'dispatch-uncertain' ||
            previous.provider !== provider ||
            !proof ||
            !Number.isSafeInteger(proof.turn) ||
            !Number.isSafeInteger(proof.startSeq) ||
            next.turn <= proof.turn ||
            next.startSeq <= proof.startSeq ||
            !Array.isArray(proof.acceptedMessageIds) ||
            !proof.acceptedMessageIds.length ||
            !proof.acceptedMessageIds.every((id) => typeof id === 'string' && id.length > 0) ||
            next.acceptedMessageIds.some((id) => proof.acceptedMessageIds.includes(id)))
            return undefined;
        return previous.key;
    }
    settle(dshSessionId, key) {
        return this.store.settle(dshSessionId, key);
    }
    read(dshSessionId, key) {
        return this.store.read(dshSessionId, key);
    }
}
//# sourceMappingURL=dispatch-ledger.js.map