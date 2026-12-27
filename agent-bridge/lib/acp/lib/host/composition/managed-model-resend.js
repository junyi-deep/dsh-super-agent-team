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
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import { unsentModelSwitchRecord, unsentModelSwitchSchema } from "../../domain/session/unsent-model-switch.js";
/** Wakes the native inbox without copying an already-visible user message into history. */
export const managedModelResendSource = 'dsh-acp-adapter/resend';
export function managedModelRetryNotice(failureSeq) {
    return createUserMessage({ source: { kind: managedModelResendSource, failureSeq }, content: [] });
}
export async function readCommittedModelRetry(ctx, session, failureSeq, signal) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const query = ctx.get('sessionQuery', false);
        if (query === undefined || !Number.isSafeInteger(failureSeq) || failureSeq < session.inheritedEventCount)
            return;
        const observation = __addDisposableResource(env_1, await query.observeSession(session.id, { ...(signal === undefined ? {} : { signal }) }), false);
        const event = observation.events[failureSeq];
        const record = event === undefined ? undefined : pluginRecordOf(event);
        if (record?.type !== unsentModelSwitchRecord)
            return;
        const parsed = unsentModelSwitchSchema.safeParse(record.data);
        const ticket = parsed.data;
        if (!ticket?.committed ||
            ticket.committed.inputSeq < observation.inheritedEventCount ||
            ticket.committed.inputSeq >= failureSeq)
            return;
        const original = observation.events[ticket.committed.inputSeq];
        if (original?.type !== 'user/message' ||
            original.data.id !== ticket.messageId ||
            original.data.source.kind !== 'user' ||
            !('rpcId' in original.data.source) ||
            original.data.source.rpcId !== ticket.requestId)
            return;
        return { ticket, input: original.data };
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