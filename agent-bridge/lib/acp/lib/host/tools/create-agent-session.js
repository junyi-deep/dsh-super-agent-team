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
import { watchSessionTool } from "./optional-session-tool.js";
import { createHash } from 'node:crypto';
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { AgentToolRegistry } from '@deepseek-ai/dsh-tools/pipeline';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { ACP_AGENT_ID_PATTERN, acpRouteId } from "../../contract/agent-config.js";
import { acpDeclaredModelRoute, acpModelSelection, isAcpModelRouteWithinBounds, } from "../../contract/model-selection.js";
import { createHandoffDestination, matchesTransferSource, transferLocation } from "../handoff/destination.js";
import { hasLocalToolHost, observeColdSources, transferHostError } from "../handoff/execution-host.js";
import { sameTransferLocation } from "../../contract/handoff.js";
const taskSource = 'dsh-acp-adapter/agent-task';
function mainSession(session) {
    return session.header.origin !== 'subagent' && !session.header.delegationDepth;
}
/** Only a foreground owner request that was both claimed and committed may create another top-level Session. */
export class CreateSessionAuthority {
    placementOf;
    turns = new WeakMap();
    constructor(placementOf) {
        this.placementOf = placementOf;
    }
    claimed(session, turn, message) {
        let state = this.turns.get(session);
        if (state?.turn !== turn) {
            state = { turn, committed: false, shared: false };
            this.turns.set(session, state);
        }
        const source = message.source;
        if ('principal' in source && source.principal !== undefined)
            state.shared = true;
        if (source.kind === 'user' && 'rpcId' in source && !state.ownerInput) {
            state.ownerInput = message.id;
            // A running turn retains the directories it started with. A later tool
            // call must not create a new chat in a silently expanded environment.
            state.placement = this.placementOf?.(session);
        }
    }
    committed(session, message) {
        const state = this.turns.get(session);
        if (!state)
            return;
        if ('principal' in message.source && message.source.principal !== undefined)
            state.shared = true;
        if (message.id === state.ownerInput && message.source.kind === 'user' && 'rpcId' in message.source)
            state.committed = true;
    }
    end(session) {
        this.turns.delete(session);
    }
    placement(session) {
        return this.turns.get(session)?.placement;
    }
    owner(session) {
        const state = this.turns.get(session);
        return mainSession(session) && state?.committed && !state.shared ? state.ownerInput : undefined;
    }
}
/** Use one key per owner request and exact task, including on ACP bridges that mint a fresh DSH call ID per retry. */
export async function createIndependentSession(deps, source, ownerInput, args, authorize) {
    authorize();
    const identity = ACP_AGENT_ID_PATTERN.test(args.agent) ? deps.targetProfile(args.agent) : undefined;
    if (identity === undefined)
        throw new Error('ACP_SESSION_UNKNOWN_AGENT: Choose an installed Agent ID: ' + deps.profileIds().slice(0, 32).join(', '));
    const provider = acpRouteId(args.agent);
    const model = acpDeclaredModelRoute(args.model);
    if (!isAcpModelRouteWithinBounds(model) || (args.task !== undefined && !args.task.trim()))
        throw new Error('ACP_SESSION_INVALID_ARGUMENT: Supply a model ID and a nonblank task when used.');
    const requireCurrent = () => {
        authorize();
        if (deps.targetProfile(args.agent) !== identity)
            throw new Error('ACP_SESSION_AGENT_CHANGED: Select the installed Agent again.');
    };
    const models = await deps.models(provider);
    requireCurrent();
    if (!models.some((row) => row.id === model)) {
        const choices = models
            .map((row) => acpModelSelection(row.id))
            .flatMap((row) => (row.kind === 'declared-model' ? [row.value] : []));
        throw new Error('ACP_SESSION_UNKNOWN_MODEL: Choose an advertised model ID: ' + choices.slice(0, 32).join(', '));
    }
    const key = createHash('sha256')
        .update(JSON.stringify([ownerInput, args.agent, args.model, args.task ?? null]))
        .digest('hex');
    if (args.task !== undefined)
        deps.checkTaskHosts(source);
    const receipt = deps.requests.reserve(source, key, args.agent, args.model, identity);
    let { sessionId, phase } = receipt;
    if (phase === 'creating') {
        sessionId = await deps.create(source, { provider, model }, sessionId, requireCurrent, !receipt.fresh);
        deps.requests.advance(source, key, 'creating', 'created', sessionId);
        phase = 'created';
    }
    requireCurrent();
    if (args.task === undefined)
        return { sessionId, status: 'created' };
    if (phase === 'submitting') {
        if (!(await deps.submitted(sessionId, key)))
            throw new Error('ACP_SESSION_TASK_UNCONFIRMED: Open session ' + sessionId + ' and check its first message.');
        requireCurrent();
        deps.requests.advance(source, key, 'submitting', 'queued', sessionId);
    }
    else if (phase === 'created') {
        // A refusal is retryable and must not look like a lost submission receipt.
        deps.checkTaskHosts(source, sessionId);
        deps.requests.advance(source, key, 'created', 'submitting', sessionId);
        await deps.submit(sessionId, args, source, key, identity);
        deps.requests.advance(source, key, 'submitting', 'queued', sessionId);
    }
    return { sessionId, status: 'task-queued' };
}
export function installCreateAgentSession(ctx, requests, profileIds, targetProfile, enabled) {
    const pending = new Set();
    let closing = false;
    ctx.inject([
        'agents',
        'tools',
        'sessions',
        'llm',
        'sessionQuery',
        'sessionController',
        'sessionPersistence',
        'workspaceRegistry',
    ], (scope) => {
        const authority = new CreateSessionAuthority((session) => transferLocation(scope, session, 'placement'));
        scope.on('agent/inbox/claimed', ({ agent, message, turn }) => authority.claimed(agent.session, turn, message), {
            global: true,
        });
        scope.on('session/event', (session, event) => {
            if (event.type === 'turn/end' || event.type === 'turn/start')
                authority.end(session);
            if (event.type === 'user/message')
                authority.committed(session, event.data);
        }, { global: true });
        const liveRoot = (agent) => scope.agents.get(agent.id) === agent &&
            scope.sessions.get(agent.id) === agent.session &&
            agent.status === 'running';
        scope.on('agent/pre-step', async ({ agent, modelSelection, signal }, next) => {
            const env_1 = { stack: [], error: void 0, hasError: false };
            try {
                const decision = await next();
                if (decision.kind !== 'enter')
                    return decision;
                const tasks = decision.messages.flatMap(({ source }) => (source.kind === taskSource ? [source] : []));
                if (!tasks.length)
                    return decision;
                const hosts = __addDisposableResource(env_1, await observeColdSources(scope, tasks.map((task) => task.sourceSessionId), signal), false);
                for (const source of tasks) {
                    hosts.check(source.sourceSessionId, agent.session);
                    if (closing ||
                        (source.launchScope !== undefined &&
                            (!sameTransferLocation(transferLocation(scope, agent.session, 'execution'), source.launchScope) ||
                                !matchesTransferSource(scope, source.sourceSessionId, source.launchScope))) ||
                        modelSelection.provider !== acpRouteId(source.agent) ||
                        modelSelection.model !== source.model ||
                        targetProfile(source.agent) !== source.profileIdentity)
                        throw new Error('ACP_SESSION_TARGET_CHANGED: The workspace, Agent or model changed before the task was admitted.');
                }
                return decision;
            }
            catch (e_1) {
                env_1.error = e_1;
                env_1.hasError = true;
            }
            finally {
                __disposeResources(env_1);
            }
        }, { prepend: true, global: true });
        const deps = {
            requests,
            profileIds,
            targetProfile,
            models: (provider) => scope.llm.listModels(provider),
            create: (source, target, id, check, existingOnly) => createHandoffDestination(scope, source, target, id, check, { existingOnly }),
            checkTaskHosts: (source, destination) => {
                if (!hasLocalToolHost(scope, source) || (destination !== undefined && !hasLocalToolHost(scope, destination)))
                    throw transferHostError(scope);
            },
            submit: async (id, args, sourceSessionId, requestKey, profileIdentity) => {
                const target = scope.agents.get(SessionId(id));
                const origin = scope.agents.get(SessionId(sourceSessionId));
                const launchScope = origin && transferLocation(scope, origin.session, 'placement');
                const selected = target?.model.current();
                if (!target ||
                    !launchScope ||
                    !sameTransferLocation(transferLocation(scope, target.session, 'execution'), launchScope) ||
                    target.status !== 'idle' ||
                    selected?.provider !== acpRouteId(args.agent) ||
                    selected.model !== acpDeclaredModelRoute(args.model) ||
                    target.session.requestHeader() !== undefined ||
                    target.inbox.nextTurn.length ||
                    target.inbox.nextStep.length ||
                    args.task === undefined)
                    throw new Error('ACP_SESSION_TARGET_CHANGED: Review the new session before sending the task.');
                target.followup(createUserMessage({
                    content: [{ type: 'text', text: args.task }],
                    source: {
                        kind: taskSource,
                        sourceSessionId,
                        requestKey,
                        agent: args.agent,
                        model: selected.model,
                        profileIdentity,
                        launchScope,
                    },
                }));
                if (!(await scope.sessions.flush(target.session)))
                    throw new Error('ACP_SESSION_TASK_UNCONFIRMED: Check the first message in the new session.');
            },
            submitted: async (id, key) => {
                const result = await scope.sessionQuery.readSession(SessionId(id));
                return result.events.some((event) => event.type === 'agent/inbox/spliced' &&
                    event.data.inserted.some((message) => message.source.kind === taskSource && message.source.requestKey === key));
            },
        };
        return watchSessionTool(ctx, scope, enabled, (child, current) => {
            const requireEnabled = () => {
                if (!current())
                    throw new HarnessError('This session creation tool has been disabled.', 'ACP_SESSION_TOOL_DISABLED');
            };
            const tool = defineTool({
                name: 'create_agent_session',
                host: 'independent',
                description: "Create an independent ACP chat for the workspace owner's current request. It starts without history. Identical calls in this request reuse the chat.",
                parameters: {
                    agent: { type: 'string', required: true, description: 'Installed Agent profile ID.' },
                    model: { type: 'string', required: true, description: 'Model ID advertised by the Agent.' },
                    task: {
                        type: 'string',
                        description: 'First task in the new Agent’s configured environment. Omit for a blank chat.',
                    },
                },
                output: {
                    schema: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                            sessionId: { type: 'string', required: true },
                            status: { type: 'string', enum: ['created', 'task-queued'], required: true },
                        },
                    },
                    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
                },
                async execute(args, exec) {
                    requireEnabled();
                    const source = exec.agent;
                    const owner = source && authority.owner(source.session);
                    if (!source || !owner)
                        throw new Error('ACP_SESSION_OWNER_REQUIRED: Ask the workspace owner to create a session from their desktop.');
                    const placement = authority.placement(source.session);
                    if (!placement)
                        throw new Error('ACP_SESSION_TARGET_CHANGED: The owning workspace is unavailable.');
                    const work = createIndependentSession(deps, source.id, owner, args, () => {
                        requireEnabled();
                        exec.signal.throwIfAborted();
                        child.fiber.assertActive();
                        if (closing || !liveRoot(source) || authority.owner(source.session) !== owner)
                            throw new Error('ACP_SESSION_OWNER_REQUIRED: The owning conversation is no longer active.');
                        if (!sameTransferLocation(transferLocation(scope, source.session, 'placement'), placement))
                            throw new Error('ACP_SESSION_TARGET_CHANGED: The owning workspace changed.');
                    });
                    pending.add(work);
                    try {
                        return await work;
                    }
                    finally {
                        pending.delete(work);
                    }
                },
            });
            const registry = new AgentToolRegistry();
            registry.register(tool);
            const expose = (agent) => {
                if (mainSession(agent.session))
                    registry.set(agent, [tool.name]);
            };
            child.on('agent/created', ({ agent }) => {
                expose(agent);
            }, { global: true });
            scope.agents.list().forEach(expose);
            // Keep the directory stable during a turn; execution checks the committed owner's authority.
            const available = () => current() && !closing && profileIds().length > 0;
            child.tools.include({
                get: (name, agent) => (available() ? registry.get(name, agent) : undefined),
                getAll: (agent) => (available() ? registry.getAll(agent) : []),
            });
        });
    });
    return async () => {
        closing = true;
        await Promise.allSettled([...pending]);
    };
}
//# sourceMappingURL=create-agent-session.js.map