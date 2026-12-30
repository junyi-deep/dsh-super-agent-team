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
import { isDeepStrictEqual } from 'node:util';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import { unsentModelSwitchRecord, unsentModelSwitchSchema } from "../../domain/session/unsent-model-switch.js";
import { observedLength, readObservedEvents } from "./observation-events.js";
import { serviceIdentity } from "./service-identity.js";
/** Wakes the native inbox without copying an already-visible user message into history. */
export const managedModelResendSource = 'dsh-acp-adapter/resend';
const admitted = new WeakMap();
export function managedModelRetryNotice(failureSeq, owner) {
    const notice = createUserMessage({ source: { kind: managedModelResendSource, failureSeq }, content: [] });
    if (owner?.retry.ticket.committed)
        admitted.set(owner.agent, { session: owner.agent.session, noticeId: notice.id, failureSeq, retry: owner.retry });
    return notice;
}
export function matchesRetryInput(input, ticket, caller) {
    return (input.id === ticket.messageId &&
        input.source.kind === 'user' &&
        'rpcId' in input.source &&
        input.source.rpcId === ticket.requestId &&
        (!caller || isDeepStrictEqual(input.source.principal, caller.principal)));
}
/**
 * The explicit retry checks the sender even for a principal-less request.
 * A subsequent internal notice can only recover an already committed message.
 */
export async function readModelRetry(cut, failureSeq, current, caller) {
    const start = cut.inheritedEventCount;
    if (!Number.isSafeInteger(failureSeq) || failureSeq < start || failureSeq >= observedLength(cut) || !current())
        return;
    const [event] = await readObservedEvents(cut, failureSeq, failureSeq + 1);
    if (!current() || event?.seq !== failureSeq)
        return;
    const record = pluginRecordOf(event);
    if (record?.type !== unsentModelSwitchRecord)
        return;
    const ticket = unsentModelSwitchSchema.safeParse(record.data).data;
    if (!ticket)
        return;
    let input;
    if (ticket.committed) {
        const { inputSeq } = ticket.committed;
        if (inputSeq < start || inputSeq >= failureSeq)
            return;
        const [original] = await readObservedEvents(cut, inputSeq, inputSeq + 1);
        if (!current() || original?.seq !== inputSeq || original.type !== 'user/message')
            return;
        input = original.data;
    }
    else if (caller) {
        // Before native commit there is no inputSeq. Stop at the nearest matching inbox insertion.
        for (let end = failureSeq; end > start && !input;) {
            const from = Math.max(start, end - 32);
            const page = await readObservedEvents(cut, from, end);
            if (!current())
                return;
            for (let i = page.length - 1; i >= 0; --i) {
                const entry = page[i];
                if (entry.seq !== from + i)
                    return;
                if (entry.type !== 'agent/inbox/spliced')
                    continue;
                input = entry.data.inserted.find((message) => message.id === ticket.messageId);
                if (input)
                    break;
            }
            end = from;
        }
    }
    if (!input || !matchesRetryInput(input, ticket, caller))
        return;
    return { ticket, input };
}
export async function readCommittedModelRetry(ctx, session, failureSeq, signal, notice) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const query = ctx.get('sessionQuery', false);
        const agent = ctx.get('agents', false)?.get(session.id);
        if (!query ||
            agent?.session !== session ||
            !Number.isSafeInteger(failureSeq) ||
            failureSeq < session.inheritedEventCount)
            return;
        signal?.throwIfAborted();
        const live = admitted.get(agent);
        if (notice && live && live.noticeId === notice.id && live.failureSeq === failureSeq) {
            if (notice.stage === 'request')
                admitted.delete(agent);
            if (live.session !== session ||
                ctx.get('sessions', false)?.get(session.id) !== session ||
                session.seq <= failureSeq ||
                !matchesRetryInput(live.retry.input, live.retry.ticket))
                return;
            return live.retry;
        }
        // The notice already started another turn, clearing the unsent projection.
        const cut = __addDisposableResource(env_1, await query.observeSession(session.id, { projectionMode: 'none', ...(signal && { signal }) }), false);
        if (cut.source !== 'live' || cut.header.id !== session.id || cut.inheritedEventCount !== session.inheritedEventCount)
            return;
        const current = () => {
            signal?.throwIfAborted();
            return (serviceIdentity(ctx.get('sessionQuery', false)) === serviceIdentity(query) &&
                ctx.get('agents', false)?.get(session.id) === agent &&
                agent.session === session &&
                ctx.get('sessions', false)?.get(session.id) === session &&
                session.seq === observedLength(cut));
        };
        const retry = await readModelRetry(cut, failureSeq, current);
        if (retry && current() && matchesRetryInput(retry.input, retry.ticket))
            return retry;
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
//# sourceMappingURL=managed-model-resend.js.map