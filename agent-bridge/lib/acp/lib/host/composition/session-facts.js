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
import { currentProjections } from "./current-projections.js";
import { isDeepStrictEqual } from 'node:util';
import { Service } from '@deepseek-ai/cordis';
import { z } from 'zod';
import { applySessionFact, initialSessionFacts, sessionFactsSchema, } from "../../domain/session/session-facts.js";
import { acpReplayPayloadOf } from "../../domain/session/acp-replay-payload.js";
import { acpCanonicalHash16 } from "../../persistence/sidecar.js";
import { projectToolSchema, RUN_CODE_NAME } from '@deepseek-ai/dsh-tools';
import { moduleOf } from "../tools/native-tool-provider.js";
import { currentTool } from "../tools/current-tool.js";
import { hasPtcSkillDeclaration, isSkillLoader } from "../../domain/session/host-system-prompt.js";
import { currentModelContextSnapshots } from "../../domain/session/model-context-snapshots.js";
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import { firstTurnOptionsRecord } from "../../domain/session/first-turn-options.js";
import { modelConfirmationSchema, unsentModelSwitchRecord } from "../../domain/session/unsent-model-switch.js";
import { readCommittedModelRetry } from "./managed-model-resend.js";
import { permitsManagedModelScope, permitsOrdinaryModelScope } from "./managed-model.js";
import { supportsAcpSessionControls } from "../../contract/model-transition.js";
import { acpModelSelection } from "../../contract/model-selection.js";
import { transferLocation } from "../handoff/destination.js";
const planDockOwnerSchema = z
    .union([z.object({ activityId: z.string(), label: z.string() }), z.object({ legacy: z.literal(true) })])
    .nullable();
const externalRecordView = { externalSubagent: true };
const ordinarySessionView = { externalSubagent: false };
const ownRequestView = { externalSubagent: false, ownModelRequest: 'recorded' };
const ownAcpRequestView = { externalSubagent: false, ownModelRequest: 'acp' };
const unroutedHistoryView = { externalSubagent: false, completedWithoutModel: true };
const acpExecutionProjection = {
    key: 'acpExecution',
    stateVersion: 15,
    stateSchema: sessionFactsSchema,
    init: (header, inheritedEventCount) => initialSessionFacts(inheritedEventCount, header.id),
    apply: applySessionFact,
    wire: {
        viewSchema: z.object({
            externalSubagent: z.boolean(),
            legacyToolEnvironment: z.literal(true).optional(),
            completedWithoutModel: z.literal(true).optional(),
            ownModelRequest: z.enum(['recorded', 'acp']).optional(),
            autoResume: z
                .object({ provider: z.string(), status: z.enum(['pending', 'delivered', 'unconfirmed']) })
                .optional(),
            unsentModelSwitch: z
                .object({ failureSeq: z.number(), modelConfirmation: modelConfirmationSchema.optional() })
                .optional(),
        }),
        view(state) {
            let view = ordinarySessionView;
            if (state.externalSubagent)
                view = externalRecordView;
            else if (state.soleRequestProvider !== null)
                view = state.soleRequestProvider && state.acpReplaySeen ? ownAcpRequestView : ownRequestView;
            else if (state.completedWithoutModel && !state.turnOpen && !state.acpReplaySeen && !state.unsentModelSwitch)
                view = unroutedHistoryView;
            if (!state.externalSubagent && state.soleRequestProvider && state.autoResume)
                view = {
                    ...view,
                    autoResume: {
                        provider: state.soleRequestProvider,
                        status: state.autoResume.delivered ? 'delivered' : state.turnOpen ? 'pending' : 'unconfirmed',
                    },
                };
            if (!state.externalSubagent && !state.turnOpen && state.unsentModelSwitch !== undefined) {
                const { failureSeq, modelConfirmation } = state.unsentModelSwitch;
                view = { ...view, unsentModelSwitch: { failureSeq, ...(modelConfirmation && { modelConfirmation }) } };
            }
            return state.legacyToolEnvironment ? { ...view, legacyToolEnvironment: true } : view;
        },
    },
};
/** Own the ready projection; consumers read domain facts without knowing its key or handle. */
export class AcpSessionFacts extends Service {
    static inject = ['sessionProjections'];
    handle;
    constructor(ctx) {
        super(ctx, 'acpSessionFacts');
    }
    async [Service.init]() {
        this.handle = await this.ctx.sessionProjections.register(acpExecutionProjection);
        await this.ctx.sessionProjections.register({
            key: 'acpPlanDock',
            stateVersion: 2,
            stateSchema: planDockOwnerSchema,
            init: () => null,
            apply(state, event) {
                if (event.type === 'turn/start')
                    return null;
                if (event.type !== 'todo/write')
                    return state;
                const owner = planDockOwnerSchema.safeParse(event.data.dshAcpPlan);
                return event.data.todos.length > 0 && owner.success ? owner.data : null;
            },
            wire: { viewSchema: planDockOwnerSchema, view: (state) => state, summary: false },
        });
    }
    read(session) {
        return this.handle.stateOf(session);
    }
}
/** Capture the ready owner so accepted work can drain after service unpublication. */
export function sessionFactsReader(ctx) {
    const owner = ctx.get('acpSessionFacts');
    if (owner === undefined)
        throw new Error('ACP execution facts owner is unavailable');
    return (session) => owner.read(session);
}
export function readSessionFacts(ctx, session) {
    return sessionFactsReader(ctx)(session);
}
function hasSkillEntryPoint(ctx, session, messages) {
    const agent = ctx.get('agents', false)?.get(session.id);
    const tools = ctx.get('tools', false);
    if (!agent || !tools)
        return false;
    const direct = currentTool(tools, 'skill', agent);
    if (direct)
        return isSkillLoader(direct);
    if (!currentTool(tools, RUN_CODE_NAME, agent))
        return false;
    const skill = tools.getRegistration('skill', agent);
    if (!skill)
        return false;
    const ptc = moduleOf(ctx, '@deepseek-ai/dsh-tool-registry-ptc');
    return (typeof ptc?.renderToolsSdk === 'function' &&
        hasPtcSkillDeclaration(messages, { ...projectToolSchema(skill, false), output: skill.output.schema }, ptc.renderToolsSdk));
}
/** Accessors always read the host's current cut, including after a policy append. */
export function acpSessionView(ctx, session, readFacts) {
    if (session === undefined)
        return undefined;
    const factsOf = readFacts ?? sessionFactsReader(ctx);
    return {
        identity: session,
        historyContinuationGuard: async (reply, signal) => {
            const env_1 = { stack: [], error: void 0, hasError: false };
            try {
                const query = ctx.get('sessionQuery', false);
                if (!query)
                    return;
                const cut = __addDisposableResource(env_1, await query.observeSession(session.id, { projectionMode: 'none', ...(signal && { signal }) }), false);
                if (cut.source !== 'live' || signal?.aborted)
                    return;
                const events = await readObservedEvents(cut);
                if (signal?.aborted ||
                    ctx.get('sessions', false)?.get(session.id) !== session ||
                    session.seq !== observedLength(cut) ||
                    events.some((e) => e.seq < reply.stepStartSeq &&
                        e.type === 'user/message' &&
                        (e.data.source.kind === 'user' || String(e.data.source.kind) === 'im') &&
                        reply.currentIds.includes(e.data.id)))
                    return;
                const event = events.findLast((e) => e.type === 'assistant/message' && e.data.message.id === reply.replyId);
                if (event?.type !== 'assistant/message' ||
                    event.data.interrupted ||
                    acpCanonicalHash16(acpReplayPayloadOf(event) ?? null) !== reply.markerHash ||
                    !events.some((e) => e.type === 'turn/end' && e.data.turn === event.data.turn && e.data.reason.kind === 'completed'))
                    return;
                const visible = session.deriveMessages();
                const answer = visible.find((m) => m.role === 'assistant' && m.id === reply.replyId);
                const original = reply.userId && visible.find((m) => m.role === 'user' && m.id === reply.userId);
                if (!answer ||
                    (reply.userId && !original) ||
                    answer.content
                        .filter((b) => b.type === 'text')
                        .map((b) => b.text)
                        .join('\n') !== reply.replyText ||
                    event.data.message.content
                        .filter((b) => b.type === 'text')
                        .map((b) => b.text)
                        .join('\n') !== reply.replyText)
                    return;
                return () => {
                    const current = session.deriveMessages();
                    return (!signal?.aborted &&
                        ctx.get('sessions', false)?.get(session.id) === session &&
                        current.includes(answer) &&
                        (!original || current.includes(original)));
                };
            }
            catch (e_1) {
                env_1.error = e_1;
                env_1.hasError = true;
            }
            finally {
                __disposeResources(env_1);
            }
        },
        readCommittedModelRetry: (seq, signal, noticeId) => readCommittedModelRetry(ctx, session, seq, signal, noticeId ? { id: noticeId, stage: 'request' } : undefined),
        recordUndispatchedModelInput: (ticket) => {
            const agent = ctx.get('agents', false)?.get(session.id);
            if (agent?.session === session &&
                agent.inbox.nextTurn.length === 0 &&
                agent.inbox.nextStep.length === 0 &&
                ctx.get('sessions', false)?.get(session.id) === session)
                appendPluginRecord(session, unsentModelSwitchRecord, ticket);
        },
        writeFirstTurnOptions: (value) => {
            appendPluginRecord(session, firstTurnOptionsRecord, value);
        },
        firstTurnAcpRoute: (provider) => {
            const agent = ctx.get('agents', false)?.get(session.id);
            const presets = ctx.get('agentPresets', false);
            const preset = presets?.presetForSession(session);
            return (agent?.session === session &&
                session.header.origin !== 'subagent' &&
                !session.header.isSeeded &&
                supportsAcpSessionControls(preset) &&
                presets?.composedPreset(agent.ctx) === preset &&
                (agent.model.current()?.provider ?? ctx.get('agentDefaultModel', false)?.currentSelection().provider) ===
                    provider);
        },
        firstTurnAcpModel: (provider) => {
            const agent = ctx.get('agents', false)?.get(session.id);
            if (agent?.session !== session)
                return;
            const route = agent.model.current() ?? ctx.get('agentDefaultModel', false)?.currentSelection();
            return route?.provider === provider ? route.model : undefined;
        },
        managedModelRoute: (provider, source) => {
            const agent = ctx.get('agents', false)?.get(session.id);
            const route = source === 'committed' ? session.requestHeader()?.config : agent?.model.current();
            return (agent?.session === session && route?.provider === provider && permitsManagedModelScope(ctx, agent, route.model));
        },
        committedNamedModel: (provider) => {
            const agent = ctx.get('agents', false)?.get(session.id);
            const route = session.requestHeader()?.config;
            return (agent?.session === session &&
                session.header.origin !== 'subagent' &&
                route?.provider === provider &&
                acpModelSelection(route.model).kind === 'declared-model' &&
                permitsOrdinaryModelScope(ctx, agent));
        },
        header: session.header,
        inheritedEventCount: session.inheritedEventCount,
        get workingDirectory() {
            return ctx.get('workingDirectory')?.get(session);
        },
        get transferLocation() {
            return transferLocation(ctx, session, 'execution');
        },
        get seq() {
            return session.seq;
        },
        get facts() {
            return factsOf(session);
        },
        captureRemoteCancelledTurn: (scope) => {
            const registry = ctx.get('agents', false);
            const owner = registry?.get(session.id);
            const matchesScope = () => {
                const facts = factsOf(session);
                return (facts.turnOpen &&
                    facts.openSteps.some((step) => step.turn === scope.turn && step.step === scope.step && step.startSeq === scope.startSeq));
            };
            if (owner?.session !== session || owner.status !== 'running' || !matchesScope())
                return undefined;
            return () => {
                const current = ctx.get('agents', false)?.get(session.id);
                if (current !== owner || current.session !== session || current.status !== 'running' || !matchesScope())
                    return false;
                current.cancel({ kind: 'hook', reason: 'acp-remote-cancelled' }, { keepInbox: true });
                return true;
            };
        },
        currentModelContextSnapshots: () => {
            const messages = session.deriveMessages();
            return currentModelContextSnapshots(messages, hasSkillEntryPoint(ctx, session, messages));
        },
        append: (type, data) => session.append(type, data),
        watchTurnEnd: (listener) => ctx.on('session/event', (owner, event) => {
            if (owner.id === session.id && event.type === 'turn/end')
                listener();
        }),
        watchWorkingDirectory: (listener) => ctx.on('session/event', (owner, event) => {
            if (owner === session && event.type === 'workspace-root/change')
                listener(event.data.cwd);
        }),
        watchRouteChange: (provider, listener) => ctx.on('agent/request', async ({ agent }, next) => {
            const config = await next();
            if (agent.id === session.id && config.provider !== provider)
                await listener();
            return config;
        }),
        watchSteering: (listener) => {
            let disposed = false;
            const check = () => {
                if (disposed)
                    return;
                const agent = ctx.get('agents')?.get(session.id);
                if (agent?.inbox.nextStep.some((message) => message.source.kind === 'user' || message.source.kind === 'user-question-reply'))
                    listener();
            };
            // Re-read after the mutation's synchronous listeners have run: an edit or
            // removal in the same task must not interrupt an otherwise valid prompt.
            const off = ctx.on('agent/inbox/inserted', ({ agent }) => {
                if (agent.id === session.id)
                    queueMicrotask(check);
            });
            queueMicrotask(check);
            return () => {
                disposed = true;
                off();
            };
        },
        planReplayAnchor: (profileId, agentSessionId) => {
            const messages = session.deriveMessages();
            for (let i = messages.length - 1; i >= 0; i--) {
                const message = messages[i];
                if (message.role !== 'assistant')
                    continue;
                const marker = acpReplayPayloadOf({ type: 'assistant/message', data: message });
                if (marker?.ownerDshSessionId === session.id &&
                    marker.profileId === profileId &&
                    marker.agentSessionId === agentSessionId &&
                    marker.activityAnchorMessageId)
                    return marker.activityAnchorMessageId;
            }
            return undefined;
        },
        publishPlan: (todos, owner) => {
            const current = currentProjections(ctx.sessionProjections, session, ['todos', 'acpPlanDock']);
            if (current?.todos === undefined)
                return;
            const dock = current.acpPlanDock;
            const sameOwner = dock && ('legacy' in dock ? !owner : dock.activityId === owner?.activityId);
            if (!sameOwner) {
                // A new checklist may occupy a vacant dock. Other plans and native writers keep their own contents.
                if (!todos.length || current.todos?.length)
                    return;
            }
            if (sameOwner && isDeepStrictEqual(todos, current.todos))
                return;
            const snapshot = { todos: [...todos], ...(todos.length && { dshAcpPlan: owner ?? { legacy: true } }) };
            session.append('todo/write', snapshot);
        },
    };
}
//# sourceMappingURL=session-facts.js.map