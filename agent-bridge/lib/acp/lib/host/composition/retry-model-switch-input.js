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
import { SessionId } from '@deepseek-ai/dsh-session';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { acpCanonicalHash16, modeIntentBindingKey, } from "../../persistence/sidecar.js";
import { observedLength } from "./observation-events.js";
import { serviceIdentity } from "./service-identity.js";
import { managedModelRetryNotice, matchesRetryInput, readModelRetry } from "./managed-model-resend.js";
import { permitsManagedModelScope, permitsOrdinaryModelScope } from "./managed-model.js";
import { acpModelSelection } from "../../contract/model-selection.js";
import { readSessionFacts } from "./session-facts.js";
// A log record identifies the input, but must never authorize a future model change.
// Reopening the chat, changing the selection or restarting the Host requires another confirmation.
const confirmedInputs = new WeakMap();
/** A resend re-admits the original Host message; the Agent checks its model again before dispatch. */
export async function retryModelSwitchInput(ctx, sidecar, sessionId, failureSeq, principal, authorized, signal, confirmPending, canSwitchNamed, confirmation) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const id = SessionId(sessionId);
        const unavailable = () => new RemoteError('session/agent-busy', 'The unsent input is no longer available for retry.', {
            reason: 'STALE_ACP_MODEL_SWITCH',
        });
        const query = ctx.get('sessionQuery', false);
        if (query === undefined)
            throw unavailable();
        const active = ctx.get('agents', false)?.get(id);
        const attached = ctx.get('sessions', false)?.get(id);
        const allowed = () => {
            signal.throwIfAborted();
            return authorized() && serviceIdentity(ctx.get('sessionQuery', false)) === serviceIdentity(query);
        };
        const observation = __addDisposableResource(env_1, await query.observeSession(id, { signal }), false);
        const currentCut = () => allowed() &&
            ctx.get('agents', false)?.get(id) === active &&
            ctx.get('sessions', false)?.get(id) === attached &&
            (attached === undefined
                ? observation.source === 'prepared'
                : observation.source === 'live' && attached.seq === observedLength(observation));
        if (observation.header.id !== id ||
            observation.header.origin === 'subagent' ||
            observation.projections?.values.acpExecution?.unsentModelSwitch?.failureSeq !== failureSeq)
            throw unavailable();
        const caller = { principal };
        const retry = await readModelRetry(observation, failureSeq, currentCut, caller);
        if (!retry || !currentCut())
            throw unavailable();
        const { ticket, input: message } = retry;
        if (ticket.committed && (await sidecar.readDispatch(id, ticket.committed.dispatchKey)))
            throw unavailable();
        if (!currentCut() || !matchesRetryInput(message, ticket, caller))
            throw unavailable();
        const controller = ctx.get('sessionController', false);
        const resolved = active === undefined ? await controller?.resolveAgent(id) : { agent: active };
        if (resolved === undefined || 'error' in resolved)
            throw unavailable();
        const { agent } = resolved;
        const session = agent.session;
        if (!allowed() ||
            (attached && attached !== session) ||
            session.id !== id ||
            session.header.origin === 'subagent' ||
            session.inheritedEventCount !== observation.inheritedEventCount)
            throw unavailable();
        // Re-selecting the same model advances the native log without changing the route string.
        const head = attached ? observedLength(observation) : session.seq;
        await agent.runMaintenance(async (maintenanceSignal) => {
            const currentOwner = () => {
                maintenanceSignal.throwIfAborted();
                return (allowed() &&
                    ctx.get('agents', false)?.get(id) === agent &&
                    ctx.get('sessions', false)?.get(id) === session &&
                    agent.session === session &&
                    session.seq === head &&
                    matchesRetryInput(message, ticket, caller) &&
                    !ctx.get('workspaceRegistry', false)?.archivedSessionIds.includes(id) &&
                    !agent.inbox.nextTurn.length &&
                    !agent.inbox.nextStep.length &&
                    isDeepStrictEqual(readSessionFacts(ctx, session).unsentModelSwitch, { ...ticket, failureSeq }));
            };
            if (!currentOwner())
                throw unavailable();
            if (!attached) {
                const env_2 = { stack: [], error: void 0, hasError: false };
                try {
                    // A cold observation does not own the session that resolveAgent later activates.
                    const live = __addDisposableResource(env_2, await query.observeSession(id, { signal, projectionMode: 'none' }), false);
                    if (live.source !== 'live' || live.header.id !== id || live.inheritedEventCount !== session.inheritedEventCount)
                        throw unavailable();
                    if (observedLength(live) !== head)
                        throw unavailable();
                    const confirmed = await readModelRetry(live, failureSeq, currentOwner, caller);
                    if (!currentOwner() || !isDeepStrictEqual(confirmed, retry))
                        throw unavailable();
                }
                catch (e_2) {
                    env_2.error = e_2;
                    env_2.hasError = true;
                }
                finally {
                    __disposeResources(env_2);
                }
            }
            const firstTurnDraft = () => ticket.committed && !agent.session.header.isSeeded && permitsOrdinaryModelScope(ctx, agent)
                ? readSessionFacts(ctx, agent.session).firstTurnOptions
                : undefined;
            const currentRoute = () => {
                const selected = agent.model.current();
                if (selected)
                    return selected;
                const fallback = ctx.get('agentDefaultModel', false)?.currentSelection();
                return firstTurnDraft()?.provider === fallback?.provider ? fallback : undefined;
            };
            const current = currentRoute();
            if (current === undefined)
                throw unavailable();
            // Another window may have switched the model before this request reached the Host.
            // Without an explicit destination a new ticket can only retry its original route.
            const expected = confirmation?.expected ?? ticket.modelConfirmation;
            if (expected && (expected.provider !== current.provider || expected.model !== current.model))
                throw unavailable();
            const assertCurrent = () => {
                if (!currentOwner())
                    throw unavailable();
                const next = currentRoute();
                if (next?.provider !== current.provider || next.model !== current.model)
                    throw unavailable();
            };
            if (message.content.some((block) => block.type === 'image')) {
                const info = await ctx.llm.resolveModelInfo(current.provider, current.model);
                assertCurrent();
                if (info.inputModalities !== undefined && !info.inputModalities.includes('image'))
                    throw new RemoteError('session/attachment-invalid', 'The selected model does not support images.', {
                        reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES',
                    });
            }
            const managed = permitsManagedModelScope(ctx, agent, current.model);
            const intent = managed ? await sidecar.readManagedModelIntent(id) : undefined;
            const readRetryBinding = async () => {
                const recovery = await sidecar.readRecoveryState(id);
                const lookup = await sidecar.readLatestBinding(id);
                if (lookup?.status !== 'ok' ||
                    (recovery && (recovery.kind !== 'healthy' || recovery.lastUserAction === 'rebind-blank')))
                    throw unavailable();
                const { binding } = lookup;
                const bindingKey = modeIntentBindingKey(binding);
                if (current.provider !== binding.provider ||
                    acpCanonicalHash16(bindingKey) !== ticket.bindingKey ||
                    (managed && (!permitsManagedModelScope(ctx, agent, current.model) || intent?.bindingKey !== bindingKey)) ||
                    (!managed &&
                        !(firstTurnDraft()?.provider === current.provider && binding.committedPromptOrdinal === 0) &&
                        !(canSwitchNamed?.(current.provider) &&
                            acpModelSelection(current.model).kind === 'declared-model' &&
                            permitsOrdinaryModelScope(ctx, agent))))
                    throw unavailable();
                return binding;
            };
            const target = ticket.modelConfirmation;
            const sameTarget = target && current.provider === target.provider && current.model === target.model;
            if (confirmation?.verify && (!sameTarget || !ticket.committed || !confirmation.allowed()))
                throw unavailable();
            // An older ticket has no reason. Only probe the same owned, healthy binding.
            // The actual pre-dispatch check will classify a legacy failure if it recurs.
            if (confirmation &&
                ticket.committed &&
                !managed &&
                !canSwitchNamed?.(current.provider) &&
                permitsOrdinaryModelScope(ctx, agent) &&
                acpModelSelection(current.model).kind === 'declared-model') {
                const bound = await sidecar.readLatestBinding(id);
                const recovery = await sidecar.readRecoveryState(id);
                assertCurrent();
                if (bound?.status !== 'ok' ||
                    bound.binding.provider !== current.provider ||
                    acpCanonicalHash16(modeIntentBindingKey(bound.binding)) !== ticket.bindingKey ||
                    (recovery && (recovery.kind !== 'healthy' || recovery.lastUserAction === 'rebind-blank')))
                    throw unavailable();
                if (bound.binding.committedPromptOrdinal > 0) {
                    if (await sidecar.hasUncertainDispatch(id))
                        throw unavailable();
                    assertCurrent();
                    await ctx.llm.listModels(current.provider);
                    assertCurrent();
                    if (sameTarget && !canSwitchNamed?.(current.provider))
                        throw new RemoteError('session/agent-busy', 'The Agent model catalog is unavailable.', {
                            reason: 'MODEL_CONFIRMATION_REQUIRED',
                        });
                }
            }
            const binding = await readRetryBinding();
            assertCurrent();
            let confirmedModel;
            if (sameTarget) {
                const previous = session.requestHeader()?.config;
                if (!ticket.committed ||
                    !confirmation?.allowed() ||
                    managed ||
                    !permitsOrdinaryModelScope(ctx, agent) ||
                    previous?.provider !== target.provider ||
                    previous.model !== target.model ||
                    !canSwitchNamed?.(current.provider) ||
                    binding.committedPromptOrdinal <= 0 ||
                    (await sidecar.hasUncertainDispatch(id)))
                    throw unavailable();
                assertCurrent();
                const key = modeIntentBindingKey(binding);
                const ordinal = binding.committedPromptOrdinal;
                if (confirmation.verify) {
                    confirmedInputs.delete(agent);
                    await confirmation.verify(binding, session, target, AbortSignal.any([signal, maintenanceSignal]), () => {
                        assertCurrent();
                        return confirmation.allowed() && permitsOrdinaryModelScope(ctx, agent);
                    });
                    const latest = await readRetryBinding();
                    if (modeIntentBindingKey(latest) !== key ||
                        latest.committedPromptOrdinal !== ordinal ||
                        (await sidecar.hasUncertainDispatch(id)) ||
                        (await sidecar.readDispatch(id, ticket.committed.dispatchKey)) ||
                        !confirmation.allowed())
                        throw unavailable();
                    assertCurrent();
                    confirmedInputs.set(agent, { sidecar, session, head, failureSeq, bindingKey: key, ordinal });
                    return;
                }
                const proof = confirmedInputs.get(agent);
                if (proof?.sidecar !== sidecar ||
                    proof.session !== session ||
                    proof.head !== head ||
                    proof.failureSeq !== failureSeq ||
                    proof.bindingKey !== key ||
                    proof.ordinal !== ordinal)
                    throw new RemoteError('session/agent-busy', 'Confirm the model before resending this input.', {
                        reason: 'MODEL_CONFIRMATION_REQUIRED',
                    });
                confirmedModel = (actualKey, actualOrdinal) => actualKey === key && actualOrdinal === ordinal && confirmation.allowed() && authorized();
            }
            if (intent && !intent.confirmed) {
                if (!confirmPending)
                    throw unavailable();
                await confirmPending(binding.profileId, intent);
                assertCurrent();
            }
            if (ticket.committed && (await sidecar.readDispatch(id, ticket.committed.dispatchKey)))
                throw unavailable();
            if (intent) {
                // A queued original confirmation advances once. Retrying a failed write also saves a new pending revision.
                const latest = await sidecar.readManagedModelIntent(id);
                if (!latest?.confirmed ||
                    (intent.confirmed
                        ? latest.revision !== intent.revision
                        : latest.revision !== intent.revision + 1 && latest.revision !== intent.revision + 2) ||
                    latest.bindingKey !== intent.bindingKey ||
                    latest.optionId !== intent.optionId ||
                    latest.target !== intent.target)
                    throw unavailable();
            }
            // A successful model confirmation or dispatch lookup does not pin the ACP binding.
            const latestBinding = await readRetryBinding();
            assertCurrent();
            if (confirmedModel && !confirmedModel(modeIntentBindingKey(latestBinding), latestBinding.committedPromptOrdinal))
                throw unavailable();
            confirmedInputs.delete(agent);
            // This single native insertion consumes the ticket synchronously, before another retry can enter.
            agent.followup(ticket.committed
                ? managedModelRetryNotice(failureSeq, { agent, retry: confirmedModel ? { ...retry, confirmedModel } : retry })
                : message);
        });
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
//# sourceMappingURL=retry-model-switch-input.js.map