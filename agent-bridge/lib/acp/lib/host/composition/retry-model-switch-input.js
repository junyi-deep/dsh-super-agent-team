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
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { unsentModelSwitchRecord, unsentModelSwitchSchema } from "../../domain/session/unsent-model-switch.js";
import { acpCanonicalHash16, modeIntentBindingKey } from "../../persistence/sidecar.js";
import { managedModelRetryNotice } from "./managed-model-resend.js";
import { permitsManagedModelScope, permitsOrdinaryModelScope } from "./managed-model.js";
import { acpModelSelection } from "../../contract/model-selection.js";
import { readSessionFacts } from "./session-facts.js";
/** A resend re-admits the original Host message; the Agent checks its model again before dispatch. */
export async function retryModelSwitchInput(ctx, sidecar, sessionId, failureSeq, principal, authorized, signal, confirmPending, canSwitchNamed) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const id = SessionId(sessionId);
        const unavailable = () => new RemoteError('session/agent-busy', 'The unsent input is no longer available for retry.', {
            reason: 'STALE_ACP_MODEL_SWITCH',
        });
        const query = ctx.get('sessionQuery', false);
        if (query === undefined)
            throw unavailable();
        const observation = __addDisposableResource(env_1, await query.observeSession(id, { signal }), false);
        if (observation.header.origin === 'subagent' ||
            failureSeq < observation.inheritedEventCount ||
            observation.projections?.values.acpExecution?.unsentModelSwitch?.failureSeq !== failureSeq)
            throw unavailable();
        const event = observation.events[failureSeq];
        const record = event === undefined ? undefined : pluginRecordOf(event);
        if (record?.type !== unsentModelSwitchRecord)
            throw unavailable();
        const parsed = unsentModelSwitchSchema.safeParse(record.data);
        if (!parsed.success)
            throw unavailable();
        const ticket = parsed.data;
        let input;
        if (ticket.committed !== undefined) {
            if (ticket.committed.inputSeq < observation.inheritedEventCount ||
                ticket.committed.inputSeq >= failureSeq ||
                (await sidecar.readDispatch(id, ticket.committed.dispatchKey)))
                throw unavailable();
            const event = observation.events[ticket.committed.inputSeq];
            if (event?.type !== 'user/message' || event.data.id !== ticket.messageId)
                throw unavailable();
            input = event.data;
        }
        for (let i = failureSeq - 1; i >= observation.inheritedEventCount && input === undefined; i--) {
            const entry = observation.events[i];
            if (entry?.type === 'agent/inbox/spliced')
                input = entry.data.inserted.find((message) => message.id === ticket.messageId);
        }
        if (input?.source.kind !== 'user' ||
            !('rpcId' in input.source) ||
            input.source.rpcId !== ticket.requestId ||
            !isDeepStrictEqual(input.source.principal, principal) ||
            !authorized())
            throw unavailable();
        const message = input;
        signal.throwIfAborted();
        const controller = ctx.get('sessionController', false);
        const active = ctx.get('agents', false)?.get(id);
        const resolved = active === undefined ? await controller?.resolveAgent(id) : { agent: active };
        if (resolved === undefined || 'error' in resolved)
            throw unavailable();
        const { agent } = resolved;
        await agent.runMaintenance(async (maintenanceSignal) => {
            const legacyPreset = () => ctx.get('agentPresets', false)?.composedPreset(agent.ctx) === 'acp-adapter';
            const firstTurnDraft = () => ticket.committed && !agent.session.header.isSeeded && permitsOrdinaryModelScope(ctx, agent)
                ? readSessionFacts(ctx, agent.session).firstTurnOptions
                : undefined;
            const currentRoute = () => {
                const selected = agent.model.current();
                if (selected)
                    return selected;
                const fallback = ctx.get('agentDefaultModel', false)?.currentSelection();
                return legacyPreset() || firstTurnDraft()?.provider === fallback?.provider ? fallback : undefined;
            };
            const current = currentRoute();
            if (current === undefined)
                throw unavailable();
            if (message.content.some((block) => block.type === 'image')) {
                const info = await ctx.llm.resolveModelInfo(current.provider, current.model);
                if (info.inputModalities !== undefined && !info.inputModalities.includes('image'))
                    throw new RemoteError('session/attachment-invalid', 'The selected model does not support images.', {
                        reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES',
                    });
            }
            const binding = await sidecar.readLatestBinding(id);
            const recovery = await sidecar.readRecoveryState(id);
            signal.throwIfAborted();
            maintenanceSignal.throwIfAborted();
            const next = currentRoute();
            if (!authorized() ||
                ctx.get('agents', false)?.get(id) !== agent ||
                ctx.get('sessions', false)?.get(id) !== agent.session ||
                (!legacyPreset() &&
                    !(firstTurnDraft()?.provider === current.provider &&
                        binding?.status === 'ok' &&
                        binding.binding.committedPromptOrdinal === 0) &&
                    !permitsManagedModelScope(ctx, agent, current.model) &&
                    !(canSwitchNamed?.(current.provider) &&
                        acpModelSelection(current.model).kind === 'declared-model' &&
                        permitsOrdinaryModelScope(ctx, agent))) ||
                ctx.get('workspaceRegistry', false)?.archivedSessionIds.includes(id) ||
                agent.inbox.nextTurn.length > 0 ||
                agent.inbox.nextStep.length > 0 ||
                readSessionFacts(ctx, agent.session).unsentModelSwitch?.failureSeq !== failureSeq ||
                binding?.status !== 'ok' ||
                acpCanonicalHash16(modeIntentBindingKey(binding.binding)) !== ticket.bindingKey ||
                (recovery !== undefined && (recovery.kind !== 'healthy' || recovery.lastUserAction === 'rebind-blank')) ||
                next?.provider !== binding.binding.provider ||
                next.provider !== current.provider ||
                next.model !== current.model)
                throw unavailable();
            if (permitsManagedModelScope(ctx, agent, current.model)) {
                const intent = await sidecar.readManagedModelIntent(id);
                if (!intent || modeIntentBindingKey(binding.binding) !== intent.bindingKey)
                    throw unavailable();
                if (!intent.confirmed) {
                    if (!confirmPending)
                        throw unavailable();
                    await confirmPending(binding.binding.profileId, intent.optionId, intent.target);
                }
                signal.throwIfAborted();
                maintenanceSignal.throwIfAborted();
                if (!authorized() ||
                    agent.inbox.nextTurn.length ||
                    agent.inbox.nextStep.length ||
                    ctx.get('agents', false)?.get(id) !== agent ||
                    readSessionFacts(ctx, agent.session).unsentModelSwitch?.failureSeq !== failureSeq ||
                    currentRoute()?.provider !== next.provider ||
                    currentRoute()?.model !== next.model)
                    throw unavailable();
            }
            // This single native insertion consumes the ticket synchronously, before another retry can enter.
            agent.followup(ticket.committed ? managedModelRetryNotice(failureSeq) : message);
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