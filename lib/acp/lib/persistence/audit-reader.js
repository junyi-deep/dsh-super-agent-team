import { redactLegacyPermissionInput } from "../domain/policy/events.js";
import { readReviewFacts } from "./review-history-reader.js";
import { assertSafeSessionId, errorMessage, isPlainObject } from "./sidecar-values.js";
/** sidecar 记录格式版本（envelope 的 `schemaVersion`）。 */
export const ACP_SIDECAR_SCHEMA_VERSION = 2;
/** 写/读路径共同承认的 v2 kind 全集（行校验用）。 */
const ACP_SIDECAR_KINDS = [
    'binding',
    'permission',
    'reconciliation',
    'replay-assessment',
    'degradation',
    'filesystem',
    'terminal',
    'session-fork',
];
export class AuditReader {
    openAudit;
    warn;
    stmtList;
    stmtListPage;
    constructor(openAudit, warn) {
        this.openAudit = openAudit;
        this.warn = warn;
    }
    prepare(db) {
        this.stmtList = db.prepare('SELECT * FROM audit WHERE dsh_session_id = ? ORDER BY seq ASC');
        this.stmtListPage = db.prepare('SELECT * FROM audit WHERE dsh_session_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?');
    }
    async readPermissionHistory(sessionId, project, beforeSeq) {
        assertSafeSessionId(sessionId);
        const db = this.openAudit(sessionId);
        return project(db ? readReviewFacts(db, sessionId, beforeSeq) : []);
    }
    list(sessionId) {
        assertSafeSessionId(sessionId);
        try {
            const db = this.openAudit(sessionId);
            if (db === undefined)
                return Promise.resolve([]);
            const rows = (this.stmtList?.all(sessionId) ?? []);
            const entries = [];
            let skipped = 0;
            for (const row of rows) {
                const entry = rowToEntry(row);
                if (entry === undefined)
                    skipped += 1;
                else
                    entries.push(entry);
            }
            if (skipped > 0)
                this.warn(`dsh-acp sidecar: skipped ${String(skipped)} malformed audit row(s) for session ${JSON.stringify(sessionId)}`);
            return Promise.resolve(entries);
        }
        catch (error) {
            return Promise.reject(error instanceof Error ? error : new Error(errorMessage(error)));
        }
    }
    listPage(sessionId, afterSeq, limit, throughSeq) {
        assertSafeSessionId(sessionId);
        if (!Number.isSafeInteger(afterSeq) || afterSeq < 0)
            throw new TypeError('dsh-acp sidecar: audit cursor must be a non-negative integer');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
            throw new TypeError('dsh-acp sidecar: audit page size must be between 1 and 100');
        if (throughSeq !== undefined && (!Number.isSafeInteger(throughSeq) || throughSeq < afterSeq))
            throw new TypeError('dsh-acp sidecar: audit snapshot head is invalid');
        try {
            const db = this.openAudit(sessionId);
            if (db === undefined)
                return Promise.resolve([]);
            const rows = throughSeq === undefined
                ? (this.stmtListPage?.all(sessionId, afterSeq, limit) ?? [])
                : db
                    .prepare('SELECT * FROM audit WHERE dsh_session_id = ? AND seq > ? AND seq <= ? ORDER BY seq ASC LIMIT ?')
                    .all(sessionId, afterSeq, throughSeq, limit);
            const entries = [];
            let skipped = 0;
            for (const row of rows) {
                const entry = rowToEntry(row);
                if (entry === undefined)
                    skipped += 1;
                else
                    entries.push(entry);
            }
            if (skipped > 0)
                this.warn(`dsh-acp sidecar: skipped ${String(skipped)} malformed audit row(s) in page for session ${JSON.stringify(sessionId)}`);
            return Promise.resolve(entries);
        }
        catch (error) {
            return Promise.reject(error instanceof Error ? error : new Error(errorMessage(error)));
        }
    }
    async listPageScan(sessionId, afterSeq, limit, throughSeq, newestFirst) {
        assertSafeSessionId(sessionId);
        if (!Number.isSafeInteger(afterSeq) || afterSeq < 0)
            throw new TypeError('dsh-acp sidecar: audit cursor must be a non-negative integer');
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
            throw new TypeError('dsh-acp sidecar: audit page size must be between 1 and 100');
        if (!Number.isSafeInteger(throughSeq) || throughSeq < afterSeq)
            throw new TypeError('dsh-acp sidecar: audit snapshot head is invalid');
        const db = this.openAudit(sessionId);
        if (db === undefined)
            return { entries: [], scannedThrough: afterSeq, scannedRecords: 0, unreadableRecords: 0, hasMore: false };
        // Use the session/sequence index in either direction. Look ahead by one
        // physical row so a malformed record cannot hide earlier readable facts.
        const order = newestFirst ? 'DESC' : 'ASC';
        const rows = db
            .prepare(`SELECT * FROM audit WHERE dsh_session_id = ? AND seq > ? AND seq <= ? ORDER BY seq ${order} LIMIT ?`)
            .all(sessionId, afterSeq, throughSeq, limit + 1);
        const hasMore = rows.length > limit;
        if (hasMore)
            rows.pop();
        const entries = [];
        let unreadableRecords = 0;
        for (const row of rows) {
            const entry = rowToEntry(row);
            if (entry === undefined)
                unreadableRecords += 1;
            else
                entries.push(entry);
        }
        const scannedThrough = rows.at(-1)?.seq ?? afterSeq;
        if (unreadableRecords > 0)
            this.warn(`dsh-acp sidecar: skipped ${String(unreadableRecords)} malformed audit row(s) in support snapshot`);
        return { entries, scannedThrough, scannedRecords: rows.length, unreadableRecords, hasMore };
    }
}
function rowToEntry(row) {
    if (!ACP_SIDECAR_KINDS.includes(row.kind))
        return undefined;
    if (typeof row.time !== 'number' || !Number.isFinite(row.time))
        return undefined;
    if (typeof row.seq !== 'number' || !Number.isInteger(row.seq) || row.seq < 1)
        return undefined;
    if (typeof row.record_id !== 'string' || row.record_id.length === 0)
        return undefined;
    if (typeof row.dsh_session_id !== 'string' || row.dsh_session_id.length === 0)
        return undefined;
    let payload;
    try {
        payload = JSON.parse(row.payload);
    }
    catch {
        return undefined;
    }
    if (!isPlainObject(payload))
        return undefined;
    const safePayload = row.kind === 'permission' ? redactLegacyPermissionInput(payload) : payload;
    return {
        schemaVersion: ACP_SIDECAR_SCHEMA_VERSION,
        recordId: row.record_id,
        seq: row.seq,
        time: row.time,
        kind: row.kind,
        dshSessionId: row.dsh_session_id,
        ...(row.acp_provider_id === null ? {} : { acpProviderId: row.acp_provider_id }),
        ...(row.acp_session_id === null ? {} : { acpSessionId: row.acp_session_id }),
        data: safePayload,
    };
}
//# sourceMappingURL=audit-reader.js.map