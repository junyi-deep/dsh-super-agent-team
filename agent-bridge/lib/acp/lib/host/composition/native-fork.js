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
import { observedLength, readObservedEvents } from "./observation-events.js";
import { isDeepStrictEqual } from 'node:util';
import { buildForkSeed, SessionId, SessionSeq } from '@deepseek-ai/dsh-session';
import { acpCanonicalHash16 } from "../../persistence/sidecar.js";
import { acpReplayPayloadOf } from "../../domain/session/acp-replay-payload.js";
import { AcpNativeForkError } from "../../domain/session/native-fork-error.js";
import { acpForkMessage } from "../../contract/fork-messages.js";
export function forkSourceHint(locale) {
    return acpForkMessage(locale, 'source');
}
export function inheritedForkMessage(locale, reason, origin) {
    switch (reason) {
        case 'agent-does-not-advertise-fork':
            return acpForkMessage(locale, origin === 'subagent' || origin === 'side' ? origin : 'conversation');
        case 'agent-does-not-advertise-historical-fork':
        case 'parent-not-idle':
        case 'seed-not-latest-semantic-boundary':
        case 'parent-recovery-required':
            return acpForkMessage(locale, reason);
        case 'parent-binding-mismatch':
        case 'parent-binding-unavailable':
            return forkSourceHint(locale);
        default:
            return acpForkMessage(locale, 'unavailable');
    }
}
/** Both the reply footer and the seeded child must address the same committed ACP reply. */
function forkReplayOwnsBinding(payload, source, binding) {
    return (payload != null &&
        payload.ownerDshSessionId === source &&
        payload.profileId === binding.profileId &&
        payload.profileGeneration === binding.generation &&
        payload.agentSessionId === binding.agentSessionId &&
        payload.bindingEpoch === binding.bindingEpoch &&
        payload.launchFingerprint === acpCanonicalHash16(binding.launchFingerprint));
}
export function forkReplayMatchesBinding(payload, source, binding) {
    return (payload != null &&
        forkReplayOwnsBinding(payload, source, binding) &&
        (payload.committedPromptOrdinal === binding.committedPromptOrdinal ||
            (Number.isSafeInteger(payload.committedPromptOrdinal) &&
                payload.committedPromptOrdinal > 0 &&
                typeof binding.committedPromptOrdinal === 'number' &&
                payload.committedPromptOrdinal < binding.committedPromptOrdinal &&
                payload.historyForkPoint !== undefined)));
}
async function replyForkUnsupported(ctx, sidecar, liveUnsupported, sessionId, atSeq) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const id = SessionId(sessionId);
        const source = ctx.sessions.get(id);
        if (!source)
            return false;
        const cut = __addDisposableResource(env_1, await ctx.sessionQuery.observeSession(id, { projectionMode: 'none' }), false);
        const start = cut.inheritedEventCount;
        const end = observedLength(cut);
        if (cut.source !== 'live' || !Number.isSafeInteger(atSeq) || atSeq < start || atSeq >= end || source.seq !== end)
            return false;
        // Ignore the inherited prefix. Read before checking the binding so a slow
        // history lookup cannot outlive the ownership and recovery checks.
        const events = await readObservedEvents(cut, start);
        if (events[atSeq - start]?.type !== 'turn/end')
            return false;
        const [lookup, recovery, uncertain] = await Promise.all([
            sidecar.readLatestBinding(id),
            sidecar.readRecoveryState(id),
            sidecar.hasUncertainDispatch(id),
        ]);
        if (lookup?.status !== 'ok' || uncertain || (recovery && recovery.kind !== 'healthy'))
            return false;
        const binding = lookup.binding;
        if (ctx.sessions.get(id) !== source ||
            source.requestHeader()?.config.provider !== binding.provider ||
            end !== source.seq)
            return false;
        for (let index = atSeq - start - 1; index >= 0; index--) {
            const event = events[index];
            if (event.type === 'turn/start')
                break;
            if (event.type !== 'assistant/message')
                continue;
            const payload = acpReplayPayloadOf(event);
            if (!payload || !forkReplayOwnsBinding(payload, sessionId, binding))
                return false;
            const head = events.findLast((item) => item.type === 'turn/start' || item.type === 'turn/end')?.seq === atSeq;
            if (head)
                return (payload.committedPromptOrdinal === binding.committedPromptOrdinal && liveUnsupported(sessionId, source, binding));
            if (!Number.isSafeInteger(payload.committedPromptOrdinal) ||
                payload.committedPromptOrdinal <= 0 ||
                binding.committedPromptOrdinal === undefined ||
                payload.committedPromptOrdinal >= binding.committedPromptOrdinal)
                return false;
            if (!payload.historyForkPoint)
                return 'historical-position';
            return liveUnsupported(sessionId, source, binding, payload.historyForkPoint) ? 'historical-position' : false;
        }
        return false;
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
/** Optional query ownership must not make every headless adapter depend on it. */
export function createNativeForkRegistrar(ctx, sidecar, liveUnsupported) {
    let owner;
    let closed = false;
    const pending = new Set();
    function track(operation) {
        pending.add(operation);
        const settled = () => {
            pending.delete(operation);
        };
        void operation.then(settled, settled);
        return operation;
    }
    const queryOwner = ctx.inject(['sessionQuery', 'sessions'], (scope) => {
        owner = scope;
        scope.effect(() => async () => {
            if (owner === scope)
                owner = undefined;
            await Promise.allSettled(pending);
        });
    });
    return {
        unsupported(sessionId, atSeq) {
            if (closed || !owner || !liveUnsupported)
                return Promise.resolve(false);
            const scope = owner;
            return track(replyForkUnsupported(scope, sidecar, liveUnsupported, sessionId, atSeq).then((result) => !closed && owner === scope && result));
        },
        register(source) {
            if (closed || owner === undefined)
                return Promise.reject(new AcpNativeForkError('unavailable', 'Native ACP fork verification is unavailable'));
            return track(registerNativeFork(owner, sidecar, source));
        },
        /** Yield this exact disposer after Sidecar cleanup and before the drain. */
        releaseQuery: queryOwner.dispose,
        async drain() {
            closed = true;
            await Promise.allSettled(pending);
        },
    };
}
/** Compare against the public native seed builder, including its tagged cut. */
export function assertNativeForkSeed(source, child, atSeq) {
    if (source.session.id === child.session.id ||
        !child.session.isSeeded ||
        child.session.parentSession !== undefined ||
        child.session.origin !== undefined ||
        child.inheritedEventCount !== atSeq + 1 ||
        source.events[atSeq]?.seq !== atSeq)
        throw new AcpNativeForkError('invalid-seed', 'ACP fork source does not match an ordinary native fork');
    const expected = buildForkSeed(source.events, SessionSeq(atSeq));
    if (!isDeepStrictEqual(child.events.slice(0, expected.length), expected))
        throw new AcpNativeForkError('invalid-seed', 'ACP fork history differs from the selected source prefix');
    // A fresh root can initialize Team mode once, immediately after session/end-seed.
    for (let index = expected.length; index < child.events.length; index++) {
        const event = child.events[index];
        if (event.seq === index) {
            if (event.type === 'model/selection' || event.type === 'session/title')
                continue;
            if (index === expected.length && event.type === 'team/mode' && isDeepStrictEqual(event.data, { enabled: true }))
                continue;
        }
        throw new AcpNativeForkError('child-changed', 'ACP fork child already has non-inherited activity');
    }
}
/** Bind an already-created native child without replacing Session creation or titles. */
export async function registerNativeFork(ctx, sidecar, source) {
    const childId = SessionId(source.dshSessionId);
    const sourceId = SessionId(source.sourceSessionId);
    const previous = await sidecar.readNativeFork(childId);
    if (previous !== undefined) {
        if (!isDeepStrictEqual(previous, source))
            throw new AcpNativeForkError('source-conflict', 'ACP native fork already has a different source or cut');
        return;
    }
    if ((await sidecar.readLatestBinding(childId)) !== undefined)
        throw new AcpNativeForkError('child-bound', 'ACP fork child is already bound');
    const binding = await sidecar.readLatestBinding(sourceId);
    if (binding?.status !== 'ok')
        throw new AcpNativeForkError('source-unavailable', 'ACP fork source has no usable binding');
    const [parent, child] = await Promise.all([
        ctx.sessionQuery.readSession(sourceId),
        ctx.sessionQuery.readSession(childId),
    ]);
    assertNativeForkSeed(parent, child, source.atSeq);
    // The source/cut is explicit; the copied replay payload remains the later
    // provider's authority for the exact remote generation and committed head.
    const current = ctx.sessions.get(childId);
    if (current !== undefined && current.seq !== child.events.length)
        throw new AcpNativeForkError('child-changed', 'ACP fork child changed while its source was being verified');
    await sidecar.recordNativeFork(source);
}
//# sourceMappingURL=native-fork.js.map