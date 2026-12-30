/** Host-owned across Loader generations. Retained until commit or confirmed session deletion. */
export class UncommittedWithdrawals {
    records = new Map();
    retain(database, sessionId, time, data, closeStore) {
        const key = JSON.stringify([database, sessionId, data.agentSessionId, data.toolCallId, data.requestId]);
        if (!this.records.has(key))
            this.records.set(key, { database, sessionId, time, data: { ...data }, closeStore });
    }
    forgetDeleted(database, sessions) {
        for (const [key, record] of this.records) {
            if (record.database === database && sessions.has(record.sessionId))
                this.records.delete(key);
        }
    }
    persist(database, sessionId, open) {
        for (const [key, record] of this.records) {
            if (record.database !== database || (sessionId !== undefined && record.sessionId !== sessionId))
                continue;
            try {
                // Standalone autocommit, before any attempt to write the audit projection.
                open()
                    .prepare('INSERT INTO pending_permission_withdrawals (dsh_session_id, acp_session_id, tool_call_id, request_id, time) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
                    .run(record.sessionId, record.data.agentSessionId, record.data.toolCallId, record.data.requestId, record.time);
                this.records.delete(key);
            }
            catch {
                throw new Error('ACP_PERMISSION_AUDIT_UNAVAILABLE');
            }
        }
    }
    /** The owning plugin may already be disabled when the Host finally stops. */
    async close() {
        const stores = new Map(Array.from(this.records.values(), (record) => [record.database, record.closeStore]));
        const results = await Promise.allSettled(Array.from(stores.values(), (close) => close()));
        if (results.some((result) => result.status === 'rejected'))
            throw new Error('ACP_PERMISSION_AUDIT_UNAVAILABLE');
    }
}
//# sourceMappingURL=uncommitted-withdrawals.js.map