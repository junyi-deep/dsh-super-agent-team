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
// Historical one-shot format adapted from @zaimokuza/dsh-acp-adapter, see NOTICE.
import { createHash } from 'node:crypto';
import { AssistantStreamAccumulator, MessageId } from '@deepseek-ai/dsh-llm';
import { SESSION_FORMAT_VERSION, SessionId, SessionLogOffset, SessionSeq, } from '@deepseek-ai/dsh-session';
import { SessionAlreadyExistsError } from '@deepseek-ai/dsh-session-persistence';
import { validateSessionLog } from '@deepseek-ai/dsh-session-store';
import { SUBAGENT_DESCRIPTOR_VERSION, foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent';
import { cleanReport, collect } from './delegations.js';
const supported = new Set(['acp-codex', 'acp-opencode']);
export function transcript(parent, provider, child) {
    const hash = createHash('sha256')
        .update(JSON.stringify([parent.id, provider, child.nativeId]))
        .digest('hex')
        .slice(0, 36);
    const id = SessionId('session-sat-' + hash);
    const { start, end } = child;
    const label = cleanReport(child.label).replace(/\s+/g, ' ').slice(0, 100);
    const header = {
        version: SESSION_FORMAT_VERSION,
        id,
        createdAt: start,
        isSeeded: false,
        cwd: parent.cwd,
        parentSession: parent.id,
        origin: 'subagent',
        delegationDepth: (parent.delegationDepth ?? 0) + 1,
    };
    const output = cleanReport(child.result).slice(0, 12000);
    const stream = new AssistantStreamAccumulator();
    stream.push({ time: end, chunk: { type: 'block-start', index: 0, blockType: 'text' } });
    stream.push({ time: end, chunk: { type: 'text-delta', index: 0, text: output } });
    stream.push({ time: end, chunk: { type: 'block-end', index: 0, block: { type: 'text', text: output } } });
    stream.push({ time: end, chunk: { type: 'finish', reason: { kind: 'stop' } } });
    const events = [
        {
            type: 'subagent/descriptor',
            seq: SessionSeq(0),
            time: start,
            data: { version: SUBAGENT_DESCRIPTOR_VERSION, mode: 'one-shot', provider: 'dsh-super-agent-team', label },
        },
        { type: 'turn/start', seq: SessionSeq(1), time: start, data: { turn: 1 } },
        { type: 'step/start', seq: SessionSeq(2), time: start, data: { turn: 1, step: 1 } },
        {
            type: 'user/message',
            seq: SessionSeq(3),
            time: start,
            data: {
                id: MessageId(id + '-task'),
                role: 'user',
                content: [{ type: 'text', text: cleanReport(child.task).slice(0, 12000) }],
                source: { kind: 'user' },
            },
            surfaceOp: 'append',
        },
        {
            type: 'assistant/message',
            seq: SessionSeq(4),
            time: end,
            data: {
                turn: 1,
                step: 1,
                message: {
                    id: MessageId(id + '-result'),
                    role: 'assistant',
                    content: [{ type: 'text', text: output }],
                    source: { kind: 'model', provider, model: 'external-subagent' },
                },
                stream: [...stream.snapshot()],
            },
            surfaceOp: 'append',
        },
        { type: 'step/end', seq: SessionSeq(5), time: end, data: { turn: 1, step: 1 } },
        { type: 'turn/end', seq: SessionSeq(6), time: end, data: { turn: 1, reason: { kind: 'completed' } } },
    ];
    validateSessionLog(header, events, SessionLogOffset(0));
    if (foldSubagentDescriptor(events)?.mode !== 'one-shot')
        throw Error('Invalid projected transcript');
    return { header, events, label };
}
async function commit(ctx, session, entry, signal) {
    const { header, events, label } = entry;
    const visible = () => ctx.sessionProjections
        .snapshot(session, ['subagentCatalog'])
        .values.subagentCatalog?.some((row) => row.id === header.id);
    if (visible() !== false)
        return;
    if (!(await ctx.sessions.flush(session)))
        return;
    signal.throwIfAborted();
    let handle;
    try {
        handle = await ctx.sessionPersistence.create(header);
    }
    catch (error) {
        if (!(error instanceof SessionAlreadyExistsError))
            throw error;
        handle = await ctx.sessionPersistence.open(header.id, 'write');
    }
    {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const writer = __addDisposableResource(env_1, handle, true);
            const prior = (await writer.read()).events;
            // Only finish a matching interrupted append. Never overwrite another history.
            if (writer.header.parentSession !== session.id ||
                writer.header.createdAt !== header.createdAt ||
                writer.header.origin !== 'subagent' ||
                writer.header.cwd !== header.cwd ||
                JSON.stringify(prior) !== JSON.stringify(events.slice(0, prior.length)))
                return;
            if (prior.length < events.length)
                await writer.append(events.slice(prior.length));
            await writer.flush();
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
    signal.throwIfAborted();
    if (ctx.sessions.get(session.id) !== session || visible() !== false)
        return;
    session.append('subagent/catalog', {
        version: 0,
        childId: header.id,
        childCreatedAt: header.createdAt,
        mode: 'one-shot',
        label,
    });
    await ctx.sessions.flush(session);
}
export class NativeChildren {
    ctx;
    signal;
    active = new Map();
    constructor(ctx, signal) {
        this.ctx = ctx;
        this.signal = signal;
    }
    sync(sid) {
        const current = this.active.get(sid);
        if (current)
            return current;
        const job = this.read(sid)
            .catch(() => {
            if (!this.signal.aborted)
                this.ctx.logger.warn('Could not project ACP delegation. Original activity remains in ACP diagnostics.');
        })
            .finally(() => this.active.delete(sid));
        this.active.set(sid, job);
        return job;
    }
    async read(sid) {
        const { ctx, signal } = this;
        const session = ctx.sessions.get(sid);
        const provider = session?.requestHeader()?.config.provider;
        if (!session || !provider || !supported.has(provider) || session.header.origin === 'subagent')
            return;
        const journal = ctx.get('dshAcp', false);
        if (!journal?.activityPage || !journal.recoverySnapshot)
            return;
        const binding = await journal.recoverySnapshot(sid);
        if (binding.dshSessionId !== sid || binding.provider !== provider || !binding.acpSessionId)
            return;
        const rows = [];
        let cursor = 0, head;
        // Bound work on very long sessions. Do not publish a partial snapshot.
        for (let n = 0; n < 64; n++) {
            const page = await journal.activityPage(sid, {
                limit: 100,
                afterRevision: cursor,
                ...(head === undefined ? { captureSnapshot: true } : { snapshotHead: head }),
            }, signal);
            head ??= page.head;
            rows.push(...page.activities);
            if (!page.hasMore) {
                for (const child of collect(provider, sid, binding.acpSessionId, rows)) {
                    signal.throwIfAborted();
                    await commit(ctx, session, transcript(session.header, provider, child), signal);
                }
                return;
            }
            if (page.nextCursor === null || page.nextCursor <= cursor)
                return;
            cursor = page.nextCursor;
        }
    }
}
//# sourceMappingURL=projection.js.map