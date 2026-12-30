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
import { observedLength, readObservedEvents } from "../composition/observation-events.js";
import { selectSessionModel } from "../composition/session-model-selection.js";
import { createHash } from 'node:crypto';
import { LlmError, ReasoningEffortId } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { sameTransferLocation } from "../../contract/handoff.js";
export function handoffWorkspaces(ctx) {
    return ctx.get('workspaceRegistry', false);
}
/** Sessions follow their recorded environment across regroupings. A new chat would
 * follow the destination workspace instead. Never silently cross that boundary. */
export function transferPlacement(ctx, id, execution, followedEnvironmentId) {
    const registry = handoffWorkspaces(ctx);
    if (!registry || registry.archivedSessionIds.includes(id))
        return undefined;
    const workspace = registry.resolveBySession(id);
    // Deleting a workspace leaves its ID in the log but removes the environment.
    // A detached chat that still follows a live environment is not ungrouped.
    if (followedEnvironmentId !== undefined &&
        followedEnvironmentId !== workspace?.defaultEnvironmentId &&
        (workspace || registry.environments.get(followedEnvironmentId)))
        return undefined;
    if (!workspace)
        return execution ? { workspaceId: null, cwd: execution } : undefined;
    const environment = registry.environments.get(workspace.defaultEnvironmentId);
    if (!environment)
        return undefined;
    const cwd = registry.environments.mainDirectory(workspace.defaultEnvironmentId);
    // Old single-root records already bind the workspace and its main directory.
    // Bind extra roots by value, without publishing directory lists in messages.
    const environmentKey = environment.resources.length > 1
        ? createHash('sha256')
            .update(JSON.stringify([environment.id, ...environment.resources.map((r) => r.path)]))
            .digest('hex')
        : undefined;
    return { workspaceId: workspace.id, cwd, ...(environmentKey && { environmentKey }) };
}
export function handoffPlacement(record) {
    return {
        workspaceId: record.workspaceId ?? null,
        cwd: record.sourceCwd,
        ...(record.environmentKey && { environmentKey: record.environmentKey }),
    };
}
export function executionLocation(placement, cwd = placement.cwd) {
    return cwd === placement.cwd ? placement : { ...placement, mainDirectory: placement.cwd, cwd };
}
/** The active project defines placement for a new chat. Execution follows its current directory. */
export function transferLocation(ctx, session, mode) {
    const execution = ctx.get('workingDirectory', false)?.get(session) ?? session.header.cwd;
    const followed = ctx.get('acpSessionFacts', false)?.read(session).followedEnvironmentId;
    const placement = transferPlacement(ctx, session.id, execution, followed);
    if (!placement || mode === 'placement')
        return placement;
    return execution ? executionLocation(placement, execution) : undefined;
}
/** Recheck ownership before admitting a queued transfer and on every history
 * page. A cold source need not be resumed to check its registry membership. */
export function matchesTransferSource(ctx, sourceId, placement, execution, observed) {
    const id = SessionId(sourceId);
    const live = ctx.get('sessions', false)?.get(id);
    if (live) {
        if (live.header.origin === 'subagent')
            return false;
        return execution === undefined
            ? sameTransferLocation(transferLocation(ctx, live, 'placement'), placement)
            : sameTransferLocation(transferLocation(ctx, live, 'execution'), executionLocation(placement, execution));
    }
    if (observed && observed.cwd !== execution)
        return false;
    return sameTransferLocation(transferPlacement(ctx, id, execution ?? placement.cwd, observed?.environmentId), placement);
}
export function observedEnvironment(events) {
    return events.findLast((event) => event.type === 'environment/change')?.data.id;
}
/** A cold session's immutable header can predate a durable change of directory. */
export function observedWorkingDirectory(header, events) {
    const change = events.findLast((event) => event.type === 'workspace-root/change');
    return change?.data.cwd ?? header.cwd;
}
export function changedSession() {
    return new RemoteError('session/agent-busy', 'The conversation changed or is busy.', {
        reason: 'HANDOFF_SESSION_CHANGED',
    });
}
/** Optional Host APIs are resolved at the time of the operation, including after a remount. */
export function observeHandoffSession(ctx, id, signal) {
    const query = ctx.get('sessionQuery');
    if (!query)
        throw new Error('Session history is unavailable.');
    return query.observeSession(id, { projectionMode: 'none', ...(signal ? { signal } : {}) });
}
export function handoffSessions(ctx) {
    const sessions = ctx.get('sessions');
    if (!sessions)
        throw new Error('Session storage is unavailable.');
    return sessions;
}
/** Storage reads can yield to a session replacement or another writer. Only
 * mutate the same live owner and, until our own writes, the same log cut. */
export function currentHandoffAgent(ctx, agent, cut) {
    return (ctx.get('agents', false)?.get(agent.id) === agent &&
        handoffSessions(ctx).get(agent.id) === agent.session &&
        (!cut || (cut.header.id === agent.id && Number(agent.session.seq) === observedLength(cut))));
}
export async function mainAgent(ctx, sessionId) {
    const controller = ctx.get('sessionController', false);
    if (!controller)
        throw new Error('The session controller is unavailable.');
    const id = SessionId(sessionId);
    if (handoffWorkspaces(ctx)?.archivedSessionIds.includes(id))
        throw changedSession();
    const result = await controller.resolveAgent(id);
    if ('error' in result)
        throw result.error;
    if (result.agent.session.header.origin === 'subagent')
        throw changedSession();
    return result.agent;
}
/** The provider or model is absent from a known catalog. An unsuccessful discovery stays retryable. */
export class UnlistedHandoffModel extends RemoteError {
    constructor(target) {
        super('session/model-unavailable', 'Select an available model.', { provider: target.provider, model: target.model });
    }
}
export async function checkHandoffModel(ctx, target, withCapacity) {
    const llm = ctx.get('llm');
    if (!llm)
        throw changedSession();
    try {
        const rows = await llm.listModels(target.provider);
        if (!rows.some((row) => row.id === target.model))
            throw new UnlistedHandoffModel(target);
    }
    catch (error) {
        if (error instanceof LlmError &&
            error.code === 'NO_ADAPTER' &&
            !llm.listProviders().some((p) => p.id === target.provider))
            throw new UnlistedHandoffModel(target);
        throw error;
    }
    const selected = {
        provider: target.provider,
        model: target.model,
        ...(target.reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(target.reasoningEffort) }),
    };
    if (withCapacity) {
        const prepared = await llm.prepareCall(selected);
        withCapacity(prepared.context?.contextWindow);
    }
    else
        await llm.resolveCallConfig(selected);
    return selected;
}
/** A host directory move injects a passive notice for the next step. Keep it for the model. */
export function handoffInboxReady(agent, allowDirectoryNotices = false) {
    return (!agent.inbox.nextTurn.length &&
        agent.inbox.nextStep.every((message) => allowDirectoryNotices && message.source.kind === 'working-directory'));
}
export class HandoffWorktreeChanged extends Error {
}
/** Host-minted requestedId is journalled before entry so a lost create reply can locate this exact destination. */
export async function createHandoffDestination(ctx, sourceSessionId, target, requestedId, authorize, options = {}) {
    const controller = ctx.get('sessionController', false);
    const workspaces = handoffWorkspaces(ctx);
    if (!controller || !workspaces || !ctx.get('sessionPersistence', false))
        throw new Error('Session storage is unavailable.');
    const source = await mainAgent(ctx, sourceSessionId);
    const workspace = workspaces.resolveBySession(source.id);
    const placement = transferLocation(ctx, source.session, 'placement');
    const preset = ctx.get('agentPresets', false)?.presetForSession(source.session);
    if (!placement || requestedId === sourceSessionId)
        throw changedSession();
    const { cwd } = placement;
    const selected = await checkHandoffModel(ctx, target);
    const requested = SessionId(requestedId);
    const sessions = handoffSessions(ctx);
    const exists = sessions.get(requested) ?? (await ctx.get('sessionPersistence', false).stat(requested));
    if ((!exists && options.existingOnly) ||
        !sameTransferLocation(transferLocation(ctx, source.session, 'placement'), placement))
        throw changedSession();
    authorize();
    if (!exists)
        options.beforeCreate?.();
    const id = exists
        ? requested
        : (await controller.create({
            sessionId: requested,
            ...(workspace ? { workspaceId: workspace.id } : { cwd }),
            ...(preset ? { agentPreset: preset } : {}),
        })).sessionId;
    authorize(id);
    const agent = await mainAgent(ctx, id);
    await agent.runMaintenance(async (signal) => {
        const env_1 = { stack: [], error: void 0, hasError: false };
        try {
            const observed = __addDisposableResource(env_1, await observeHandoffSession(ctx, id, signal), false);
            const events = await readObservedEvents(observed);
            if (!currentHandoffAgent(ctx, agent, observed) ||
                !sameTransferLocation(transferLocation(ctx, source.session, 'placement'), placement) ||
                !sameTransferLocation(transferLocation(ctx, agent.session, 'placement'), placement) ||
                agent.session.header.cwd !== cwd ||
                agent.session.header.isSeeded ||
                agent.session.header.origin === 'subagent' ||
                (preset && ctx.get('agentPresets', false)?.presetForSession(agent.session) !== preset) ||
                !handoffInboxReady(agent, options.destinationWorktree !== undefined) ||
                agent.session.requestHeader() ||
                events.some((event) => event.type === 'turn/start'))
                throw changedSession();
            signal.throwIfAborted();
            authorize(id);
            // sessionController.create owns attachment. Never reattach a detached destination on retry.
            const execution = executionLocation(placement, options.destinationWorktree);
            const current = transferLocation(ctx, agent.session, 'execution');
            if (options.destinationWorktree && !sameTransferLocation(current, execution)) {
                // A new chat starts at the current main directory. Only move an untouched
                // destination. A retry may already have committed the move or the user may have taken over.
                const previouslyMoved = events.some((event) => event.type === 'workspace-root/change' && event.data.cwd !== cwd);
                if (!sameTransferLocation(current, placement) || previouslyMoved)
                    throw new HandoffWorktreeChanged('The destination has moved since its creation.');
                const directories = ctx.get('workingDirectory', false);
                if (!directories || !handoffInboxReady(agent) || sessions.get(id) !== agent.session)
                    throw changedSession();
                await directories.set(agent, options.destinationWorktree, signal);
                signal.throwIfAborted();
                authorize(id);
            }
            if (!sameTransferLocation(transferLocation(ctx, agent.session, 'execution'), execution) ||
                !handoffInboxReady(agent, options.destinationWorktree !== undefined) ||
                !currentHandoffAgent(ctx, agent))
                throw changedSession();
            selectSessionModel(agent, selected);
            await sessions.flush(agent.session);
            signal.throwIfAborted();
            authorize(id);
            if (!currentHandoffAgent(ctx, agent) ||
                !sameTransferLocation(transferLocation(ctx, agent.session, 'execution'), execution))
                throw changedSession();
        }
        catch (e_1) {
            env_1.error = e_1;
            env_1.hasError = true;
        }
        finally {
            __disposeResources(env_1);
        }
    });
    return id;
}
//# sourceMappingURL=destination.js.map