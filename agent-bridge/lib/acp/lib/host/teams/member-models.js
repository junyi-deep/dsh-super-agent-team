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
import { SessionLogOffset } from '@deepseek-ai/dsh-session';
import { observedLength, readObservedEvents } from "../composition/observation-events.js";
import { currentProjections } from "../composition/current-projections.js";
import { selectSessionModel } from "../composition/session-model-selection.js";
import { modeIntentBindingKey } from "../../persistence/sidecar.js";
import { acpSelectOption } from "../../contract/config-options.js";
import { ACP_CURRENT_CONFIG_MODEL_ID, acpDeclaredModelRoute, isAcpAgentManagedModel, } from "../../contract/model-selection.js";
import { localSubagentIdentity } from "../subagent/tree.js";
import { requiresAcpModelSwitchExit } from "../../contract/model-transition.js";
import { LlmError } from '@deepseek-ai/dsh-llm';
import { hasPersistedModelSelection } from "./persisted-model-selection.js";
/** Native selection owns all new choices; the sidecar only imports pending RC.5 intent. */
export function createMemberModels(ctx, { sidecar, adapterFor }) {
    const llm = ctx.get('llm');
    if (llm === undefined)
        throw new Error('ACP_TEAM_MODELS_UNAVAILABLE');
    const selectionFor = async (id, provider, current = () => true) => {
        const binding = await sidecar.readLatestBinding(id);
        if (!current())
            return undefined;
        const saved = await sidecar.readMemberModelSelection(id);
        return binding?.status === 'ok' &&
            binding.binding.provider === provider &&
            saved?.bindingKey === modeIntentBindingKey(binding.binding)
            ? saved
            : undefined;
    };
    const lifetime = new AbortController();
    let active = true;
    ctx.effect(() => () => {
        active = false;
        lifetime.abort();
    });
    const nativeKey = (choice) => choice === undefined
        ? undefined
        : choice === null
            ? 'null'
            : JSON.stringify([choice.provider, choice.model, choice.reasoningEffort ?? null]);
    const sessions = ctx.get('sessions');
    const liveCut = (id) => {
        const agent = ctx.get('agents', false)?.get(id);
        const session = agent?.session ?? sessions?.get(id);
        if (session === undefined)
            return undefined;
        const projection = currentProjections(ctx.get('sessionProjections', false), session, [
            'modelSelection',
        ])?.modelSelection;
        if (!projection)
            throw new Error('ACP_TEAM_MODELS_UNAVAILABLE');
        return {
            session,
            sessionSeq: session.seq,
            lastUsed: session.requestHeader()?.config,
            next: agent?.model.current() ?? projection?.next ?? null,
            recorded: projection?.next,
            nativeSelectionKey: nativeKey(projection?.next),
        };
    };
    const currentCut = async (id) => {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const live = liveCut(id);
            if (live !== undefined)
                return live;
            const query = ctx.get('sessionQuery', false);
            if (query === undefined)
                throw new Error('ACP_TEAM_MODELS_UNAVAILABLE');
            const observation = __addDisposableResource(env_1, await query.observeSession(id), false);
            const next = observation.projections?.values.modelSelection?.next;
            return {
                session: undefined,
                sessionSeq: observedLength(observation),
                lastUsed: observation.projections?.values.modelSelection?.lastUsed,
                next: next ?? null,
                recorded: next,
                nativeSelectionKey: nativeKey(next),
            };
        }
        catch (e_1) {
            env_1.error = e_1;
            env_1.hasError = true;
        }
        finally {
            __disposeResources(env_1);
        }
    };
    const canApply = async (id, saved, cut) => {
        const env_2 = { stack: [], error: void 0, hasError: false };
        try {
            if (saved.sessionSeq === undefined)
                return cut.recorded === null;
            if (saved.nativeSelectionKey === undefined || saved.nativeSelectionKey !== cut.nativeSelectionKey)
                return false;
            if (saved.sessionSeq === cut.sessionSeq)
                return true;
            if (saved.sessionSeq > cut.sessionSeq)
                return false;
            const query = ctx.get('sessionQuery', false);
            if (query === undefined)
                return false;
            // Failed cold activation can persist end-seed markers before our listener.
            // Inspect this exceptional suffix through one immutable public observation;
            // any model change, ABA sequence, request or other activity invalidates it.
            const observation = __addDisposableResource(env_2, await query.observeSession(id), false);
            if (observedLength(observation) !== cut.sessionSeq ||
                nativeKey(observation.projections?.values.modelSelection?.next) !== saved.nativeSelectionKey)
                return false;
            const suffix = await readObservedEvents(observation, saved.sessionSeq);
            return (observation.data.seq === cut.sessionSeq &&
                suffix.every((event) => event.type === 'session/end-seed' && event.data.inherited !== true));
        }
        catch (e_2) {
            env_2.error = e_2;
            env_2.hasError = true;
        }
        finally {
            __disposeResources(env_2);
        }
    };
    // Agent creation is awaited before queued input can prepare its first step.
    // Native model ownership restores already-live members on late mount; never
    // retarget an assembling step from system-prompt/assemble or agent/request.
    ctx.on('agent/created', async ({ agent, signal }) => {
        const provider = agent.model.current()?.provider;
        if (localSubagentIdentity(ctx, agent) === undefined || provider === undefined || adapterFor(provider) === undefined)
            return;
        const selected = agent.model.current();
        const session = agent.session;
        const selectedSeq = session.seq;
        const owns = () => active && !signal?.aborted && agent.session === session && ctx.get('agents', false)?.get(agent.id) === agent;
        const saved = await selectionFor(agent.id, provider, owns);
        if (!owns() || saved === undefined)
            return;
        const cut = await currentCut(agent.id);
        if (!owns() || agent.session.seq !== selectedSeq)
            return;
        const applicable = await canApply(agent.id, saved, cut);
        if (!owns() || agent.session.seq !== selectedSeq || !applicable)
            return;
        if (requiresAcpModelSwitchExit(cut.lastUsed, { provider, model: saved.model }, (route) => adapterFor(route) !== undefined))
            return;
        const current = agent.model.current();
        if (current?.provider !== selected?.provider ||
            current?.model !== selected?.model ||
            current?.reasoningEffort !== selected?.reasoningEffort)
            return;
        const selection = { provider, model: saved.model };
        const before = session.seq;
        selectSessionModel(agent, selection);
        // A no-op must be matched to the earlier durable selection. A same-value
        // reselection while reading changes the sequence and invalidates this proof.
        const after = session.seq;
        const unchanged = () => owns() && session.seq === after;
        let seq = before;
        if (after === before) {
            const events = await session.readEvents(SessionLogOffset(0), before);
            const prior = events.findLast((event) => event.type === 'model/selection');
            if (events.length !== before || !prior)
                return;
            seq = prior.seq;
        }
        if (!unchanged() || !sessions || !(await sessions.flush(session)) || !unchanged())
            return;
        if ((await hasPersistedModelSelection(ctx, agent, seq, selection)) && unchanged()) {
            await sidecar.clearMemberModelSelection(agent.id, saved);
        }
    });
    const facts = async (id, provider) => {
        const child = ctx.get('agents', false)?.get(id);
        const adapter = adapterFor(provider);
        const snapshot = await adapter?.agentSessionSnapshot(id).catch(() => undefined);
        const reported = acpSelectOption(snapshot?.configOptions, 'model');
        // Session snapshots expose Agent values, whereas member selectors consume
        // Host routes. Opaque option ids do not declare a model selector.
        const reportedModel = snapshot === undefined
            ? null
            : reported !== undefined
                ? acpDeclaredModelRoute(reported.currentValue)
                : ACP_CURRENT_CONFIG_MODEL_ID;
        const selected = await selectionFor(id, provider);
        const cut = await currentCut(id);
        const currentModel = (cut.lastUsed?.provider === provider ? cut.lastUsed.model : undefined) ?? reportedModel;
        const next = selected !== undefined && (await canApply(id, selected, cut))
            ? selected.model
            : cut.next?.provider === provider
                ? cut.next.model
                : null;
        return {
            currentModel,
            pendingModel: next !== currentModel ? next : null,
            writable: snapshot?.modeWritable === true && child?.status !== 'running',
            ...(cut.lastUsed?.provider === provider ? { unavailableReason: 'model-switch' } : {}),
        };
    };
    return {
        facts,
        async catalog(provider) {
            return (await llm.listModels(provider))
                .filter((model) => !isAcpAgentManagedModel(model.id))
                .map((model) => ({ id: model.id, name: model.name }));
        },
        async save(id, provider, model, authorize) {
            const binding = await sidecar.readLatestBinding(id);
            if (binding?.status !== 'ok' || binding.binding.provider !== provider)
                throw new Error('ACP_BINDING_UNAVAILABLE');
            const legacy = await sidecar.readMemberModelSelection(id);
            // Catalog and binding reads may yield while a mailbox wakes the member.
            const observed = await currentCut(id);
            authorize();
            // Even a live cut yielded at the await above. A first request can finish
            // and return the member to idle in that gap. Re-read the native owner
            // synchronously before handing ownership to the native member manager.
            const live = liveCut(id);
            const cut = live ?? observed;
            if (requiresAcpModelSwitchExit(cut.lastUsed, { provider, model }, (route) => adapterFor(route) !== undefined))
                throw LlmError.fromFailure({
                    message: 'This ACP member cannot change models after its first request. Keep its current model or create an independent session.',
                    code: 'ACP_MODEL_SWITCH_UNAVAILABLE',
                });
            if ((observed.session !== undefined && observed.session !== live?.session) ||
                cut.sessionSeq !== observed.sessionSeq ||
                cut.nativeSelectionKey !== observed.nativeSelectionKey)
                throw new Error('ACP_TEAM_MODEL_SELECTION_CHANGED');
            if (cut.nativeSelectionKey === undefined)
                throw new Error('ACP_TEAM_MODELS_UNAVAILABLE');
            const manager = ctx.get('subagents', false);
            if (!manager)
                throw new Error('ACP_TEAM_MODELS_UNAVAILABLE');
            // A resident child's request can start during native route validation.
            // Stop before its next-model event would cross an established ACP binding.
            const started = new AbortController();
            const off = ctx.on('session/event', (session, event) => {
                if (session.id === id &&
                    event.type === 'request/header' &&
                    requiresAcpModelSwitchExit(event.data.header.config, { provider, model }, (route) => adapterFor(route) !== undefined))
                    started.abort(new Error('ACP_TEAM_MODEL_SELECTION_CHANGED'));
            });
            try {
                await manager.selectModel(id, { provider, model }, { kind: 'user' }, AbortSignal.any([lifetime.signal, started.signal]));
            }
            finally {
                off();
            }
            if (legacy?.bindingKey === modeIntentBindingKey(binding.binding))
                await sidecar.clearMemberModelSelection(id, legacy);
        },
    };
}
//# sourceMappingURL=member-models.js.map