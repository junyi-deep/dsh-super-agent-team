var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { addAbortListener } from 'node:events';
import { checkSessionLog, SessionId, SessionLogOffset, } from '@deepseek-ai/dsh-session';
import { ArraySessionData, ReadonlyArraySessionData } from '@deepseek-ai/dsh-session-data';
import { pluginRecordOf, Session as StoredSession } from '@deepseek-ai/dsh-session-store';
import { SessionAlreadyOwnedError, SessionFormatUnsupportedError, SessionPersistenceCorruptionError, SessionPersistenceNotFoundError, } from '@deepseek-ai/dsh-session-persistence';
import { currentProjections } from "./current-projections.js";
import { handoffWorkspaces } from "../handoff/destination.js";
import { firstTurnOptionsRecord } from "../../domain/session/first-turn-options.js";
import { unsentModelSwitchRecord } from "../../domain/session/unsent-model-switch.js";
import { acpCanonicalHash16 } from "../../persistence/sidecar-values.js";
/**
 * Cache.write needs a Session. Its readonlyView and every state must end at the
 * physical log, even for an interrupted turn. Replay the surface in a separate
 * memory array so Session.fromData's resume marker cannot enter that log or view.
 * Neither array owns a persistence handle or enters the Session Store.
 */
class HistoricalSession extends ReadonlyArraySessionData {
    id = this.header.id;
    firstLiveSeq = this.seq;
    firstLifecycleSeq = this.seq;
    currentBatchPublication = undefined;
    surface;
    requestHeader;
    requestContext;
    toolHistory;
    deriveMessages;
    deriveEventMessage;
    constructor(ctx, log) {
        super(log, ctx.sessionData);
        const replay = StoredSession.fromData(new ArraySessionData({ ...log, events: [...log.events] }, ctx.sessionData), {
            mode: 'restore',
            projections: ctx.sessions.messageProjections,
        });
        this.surface = replay.surface;
        this.requestHeader = replay.requestHeader.bind(replay);
        this.requestContext = replay.requestContext.bind(replay);
        this.toolHistory = replay.toolHistory.bind(replay);
        this.deriveMessages = replay.deriveMessages.bind(replay);
        this.deriveEventMessage = replay.deriveEventMessage.bind(replay);
    }
    ownEvents() {
        return this.events.slice(this.inheritedEventCount);
    }
    isOwnSeq(seq) {
        return seq >= this.inheritedEventCount && seq < this.seq;
    }
    append() {
        throw new Error('A historical ACP session is read-only.');
    }
}
const listKeys = ['sessionListMetadata'];
// Directory enumeration and reads may outlive their signal. Drop late results,
// including rejections. Never detach a write open, cache commit or lease close.
async function readOnly(operation, signal) {
    const stopped = Promise.withResolvers();
    const listener = addAbortListener(signal, () => stopped.reject(signal.reason));
    try {
        const value = await Promise.race([operation, stopped.promise]);
        signal.throwIfAborted();
        return value;
    }
    finally {
        listener[Symbol.dispose]();
    }
}
// Native error messages can contain session paths or log fragments.
export function historyRepairError(error) {
    if (error instanceof SessionPersistenceCorruptionError)
        return 'corrupt';
    if (error instanceof SessionFormatUnsupportedError)
        return 'unsupported-format';
    if (error instanceof DOMException && error.name === 'TimeoutError')
        return 'timeout';
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (typeof code === 'string' &&
        ['EACCES', 'EPERM', 'ENOSPC', 'EIO', 'EROFS', 'EMFILE', 'SESSION_DATA_CORRUPT'].includes(code))
        return code;
    return 'unknown';
}
/** Older option and retry checkpoints could leave a completed ACP conversation listed as blank. */
export async function repairHiddenAcpSessions(ctx, sidecar, signal) {
    if (signal.aborted)
        return;
    const workspaces = handoffWorkspaces(ctx);
    if (!workspaces)
        return;
    // Resolve the optional peer separately so a failure inside an installed provider still surfaces.
    try {
        import.meta.resolve('@deepseek-ai/dsh-session-persistence-jsonl');
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ERR_MODULE_NOT_FOUND')
            return;
        throw error;
    }
    const { JsonlSessionPersistence } = await import('@deepseek-ai/dsh-session-persistence-jsonl');
    if (signal.aborted)
        return;
    // SQLite may migrate a JSONL on open, or rehydrate cold storage even for an existing SQLite row.
    const storage = ctx.sessionPersistence;
    if (!(storage instanceof JsonlSessionPersistence))
        return;
    const bindings = await sidecar.listBindings();
    if (bindings.length === 0 || signal.aborted)
        return;
    const cache = ctx.sessionProjectionCache;
    const projections = ctx.sessionProjections;
    const repaired = new Set();
    const archived = new Set(workspaces.archivedSessionIds);
    const candidates = new Set();
    for (const { dshSessionId } of bindings) {
        const id = SessionId(dshSessionId);
        if (!archived.has(id) && !ctx.sessions.get(id))
            candidates.add(id);
    }
    if (candidates.size === 0)
        return;
    // JSONL stat searches every project for one ID. One concurrency-limited native
    // listing instead skips deleted IDs across restarts, without pruning bindings
    // or delaying the rediscovery of a restored log.
    let records;
    try {
        const snapshots = await readOnly(storage.list({ signal }), signal);
        records = new Map();
        for (const record of snapshots) {
            if (candidates.has(record.header.id))
                records.set(record.header.id, record);
        }
    }
    catch (error) {
        if (signal.aborted)
            return;
        // Another project's broken directory must not hide healthy ACP sessions.
        ctx.logger.warn(`Could not list historical ACP sessions [stage=list error=${historyRepairError(error)}]. Checking bound sessions individually.`);
    }
    const warned = new Set();
    for (const id of records?.keys() ?? candidates) {
        if (signal.aborted)
            return;
        const unavailable = () => ctx.sessions.get(id) || workspaces.archivedSessionIds.includes(id);
        if (unavailable())
            continue;
        let stage = 'stat';
        try {
            const record = records ? records.get(id) : await readOnly(storage.stat(id, { signal }), signal);
            if (signal.aborted)
                return;
            if (record?.formatStatus !== 'current' || record.location?.kind !== 'jsonl')
                continue;
            stage = 'metadata';
            const metadata = () => projections.getProjectionsFromCache(record.header, listKeys);
            const previous = metadata();
            const row = previous?.meta.sessionListMetadata;
            if (!row?.registered || row.error || previous?.values.sessionListMetadata?.blank !== true)
                continue;
            const readSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
            const unchanged = async () => {
                stage = 'stat';
                const current = await readOnly(storage.stat(id, { signal: readSignal }), readSignal);
                return (current?.formatStatus === 'current' &&
                    current.revision === record.revision &&
                    current.location?.path === record.location?.path &&
                    !readSignal.aborted &&
                    !unavailable());
            };
            // The listing can be older than an individual lookup by the time we
            // reach this candidate. Revalidate before opening even a read handle.
            if (records && !(await unchanged()))
                continue;
            if (readSignal.aborted)
                continue;
            stage = 'read';
            const data = await readOnly(ctx.sessionData.open(id, { mode: 'read', signal: readSignal }), readSignal);
            // A read open can synthesize turn closers. Ignore those and refold without
            // the stale checkpoint that the persisted provider may have seeded.
            const end = data.persistedEventCount;
            if (end === undefined || end > data.seq || readSignal.aborted)
                continue;
            const events = await readOnly(data.readEvents(SessionLogOffset(0), end), readSignal);
            const own = (event) => event.seq >= data.inheritedEventCount;
            const firstTurn = events.find((event) => own(event) && event.type === 'turn/start');
            if (!firstTurn ||
                row.seq >= firstTurn.seq ||
                !events.some((event) => own(event) &&
                    event.type === 'user/message' &&
                    event.data.source.kind === 'user' &&
                    event.data.content.some((part) => part.type !== 'text' || part.text.trim().length > 0)) ||
                !events.some((event) => {
                    const record = own(event) && pluginRecordOf(event);
                    return record && (record.type === firstTurnOptionsRecord || record.type === unsentModelSwitchRecord);
                }))
                continue;
            if (readSignal.aborted || unavailable())
                continue;
            stage = 'replay';
            const log = checkSessionLog(id, data.header, events, data.inheritedEventCount, 'shared-frozen');
            const session = new HistoricalSession(ctx, log);
            if (session.seq !== end ||
                currentProjections(projections, session, listKeys)?.sessionListMetadata?.blank !== false)
                continue;
            // A *persistence* handle only holds exclusive ownership on a current
            // JSONL. A sessionData write open would persist interrupted-turn closers.
            // Recheck before claiming ownership (a legacy artifact can migrate on open)
            // and again inside the lease to catch a concurrent writer.
            if (!(await unchanged()) || readSignal.aborted)
                continue;
            {
                const env_1 = { stack: [], error: void 0, hasError: false };
                try {
                    stage = 'lease';
                    const lease = __addDisposableResource(env_1, await storage.open(id, 'write', { signal: readSignal }), true);
                    if (readSignal.aborted || lease.inheritedEventCount !== data.inheritedEventCount)
                        continue;
                    if (!(await unchanged()) || readSignal.aborted)
                        continue;
                    stage = 'write';
                    const beforeWrite = metadata();
                    if (beforeWrite?.meta.sessionListMetadata?.seq !== row.seq ||
                        beforeWrite.values.sessionListMetadata?.blank !== true)
                        continue;
                    await cache.write(session);
                }
                catch (e_1) {
                    env_1.error = e_1;
                    env_1.hasError = true;
                }
                finally {
                    const result_1 = __disposeResources(env_1);
                    if (result_1)
                        await result_1;
                }
            }
            if (signal.aborted)
                return;
            const confirmed = metadata();
            if (confirmed?.meta.sessionListMetadata?.seq === end - 1 && confirmed.values.sessionListMetadata?.blank === false)
                repaired.add(id);
        }
        catch (error) {
            if (signal.aborted)
                return;
            if (error instanceof SessionAlreadyOwnedError || error instanceof SessionPersistenceNotFoundError)
                continue;
            const reason = `stage=${stage} error=${historyRepairError(error)}`;
            if (warned.has(reason))
                continue;
            warned.add(reason);
            ctx.logger.warn(`Could not refresh a historical ACP session [${reason} session=${acpCanonicalHash16(id)}].`);
        }
    }
    if (repaired.size === 0 || signal.aborted)
        return;
    const listed = await readOnly(ctx.sessionController.list({}, signal), signal).catch((error) => {
        if (!signal.aborted)
            throw error;
    });
    if (!listed)
        return;
    for (const summary of listed.items) {
        if (signal.aborted)
            return;
        // The native visibility event upserts the actual list row and checks Session access per recipient.
        if (summary.blank ||
            !repaired.has(summary.sessionId) ||
            ctx.sessions.get(summary.sessionId) ||
            workspaces.archivedSessionIds.includes(summary.sessionId))
            continue;
        try {
            ctx.emit('api-session/added', summary);
        }
        catch (error) {
            if (!(error instanceof AggregateError))
                throw error;
            ctx.logger.warn('A session list listener failed while publishing a repaired conversation.');
        }
    }
}
//# sourceMappingURL=repair-hidden-sessions.js.map