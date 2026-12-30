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
import { randomUUID } from 'node:crypto';
import { hasLocalToolHost, observeColdSources, transferHostError } from "./execution-host.js";
import { Service } from '@deepseek-ai/cordis';
import { createUserMessage, HarnessError } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol';
import { deliveryPrompt, sameTransferLocation } from "../../contract/handoff.js";
import { mainAgent, handoffInboxReady, HandoffWorktreeChanged, UnlistedHandoffModel, checkHandoffModel, changedSession, createHandoffDestination, currentHandoffAgent, handoffWorkspaces, observeHandoffSession, observedWorkingDirectory, handoffSessions, transferLocation, transferPlacement, executionLocation, handoffPlacement, matchesTransferSource, observedEnvironment, } from "./destination.js";
import { handoffInputBudget, handoffReceipt, ownsHandoffMessage, summaryPrompt } from "./messages.js";
function view(record) {
    const { provider, model, reasoningEffort } = record.target;
    return {
        id: record.id,
        revision: record.revision,
        sourceSessionId: record.sourceSessionId,
        phase: record.phase,
        destinationSessionId: record.destinationUnavailable ? null : record.destinationSessionId,
        target: { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) },
        document: record.document,
        allowHistory: record.phase !== 'draft' && record.allowHistory,
        instruction: record.instruction,
    };
}
function pending(agent, id, part) {
    return [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find((m) => ownsHandoffMessage(m, id, part));
}
function invalid() {
    return new RemoteError('gateway/bad-request', 'Invalid session handoff request.', {});
}
function staleDraft() {
    return new RemoteError('session/agent-busy', 'The handoff draft changed in another window.', {
        reason: 'HANDOFF_STALE_DRAFT',
    });
}
export class AcpHandoffs extends Service {
    store;
    profileIdentity;
    historyEnabled;
    closed = false;
    requests = new Map();
    constructor(ctx, store, profileIdentity, historyEnabled = () => true) {
        super(ctx, 'acpHandoffs');
        this.store = store;
        this.profileIdentity = profileIdentity;
        this.historyEnabled = historyEnabled;
        // A picker in another window can change the route after the user clicks Send.
        // Recheck the selection that the host actually captured for the step.
        ctx.on('agent/pre-step', async ({ agent, modelSelection, signal }, next) => {
            const env_1 = { stack: [], error: void 0, hasError: false };
            try {
                const decision = await next();
                if (decision.kind !== 'enter' || !decision.messages.some((m) => m.source.kind === 'acp-handoff'))
                    return decision;
                const sources = decision.messages.flatMap(({ source }) => {
                    if (source.kind !== 'acp-handoff' || source.part !== 'delivery')
                        return [];
                    const record = this.store.readHandoff(agent.id, source.operationId);
                    return record?.phase === 'queued' && record.destinationSessionId === agent.id ? [record.sourceSessionId] : [];
                });
                const hosts = __addDisposableResource(env_1, await observeColdSources(ctx, sources, signal), false);
                const messages = decision.messages.flatMap((m) => {
                    if (m.source.kind !== 'acp-handoff')
                        return [m];
                    const record = this.store.readHandoff(agent.id, m.source.operationId);
                    if (!record || record.automatic || this.closed || !this.sameProfiles(record))
                        return [];
                    if (m.source.launchScope &&
                        !sameTransferLocation(transferLocation(ctx, agent.session, 'execution'), m.source.launchScope))
                        return [];
                    const matches = m.source.part === 'summary'
                        ? record.phase === 'summarizing' &&
                            record.sourceSessionId === agent.id &&
                            record.sourceProvider === modelSelection.provider &&
                            record.sourceModel === modelSelection.model
                        : record.phase === 'queued' &&
                            record.destinationSessionId === agent.id &&
                            record.target.provider === modelSelection.provider &&
                            record.target.model === modelSelection.model;
                    if (!matches)
                        return [];
                    if (m.source.part === 'delivery') {
                        if (!matchesTransferSource(ctx, record.sourceSessionId, handoffPlacement(record), record.sourceExecutionCwd ?? record.sourceCwd))
                            return [];
                        hosts.check(record.sourceSessionId, agent.session);
                    }
                    // Settings may have changed since delivery was queued. Leave the committed transcript intact.
                    if (m.source.part === 'delivery' && record.allowHistory && !this.historyEnabled())
                        return [{ ...m, content: [{ type: 'text', text: deliveryPrompt({ ...record, allowHistory: false }) }] }];
                    return [m];
                });
                return messages.length ? { ...decision, messages } : { kind: 'reject' };
            }
            catch (e_1) {
                env_1.error = e_1;
                env_1.hasError = true;
            }
            finally {
                __disposeResources(env_1);
            }
        }, { prepend: true });
    }
    sameProfiles(record) {
        return (this.profileIdentity(record.sourceProvider) === record.sourceIdentity &&
            this.profileIdentity(record.target.provider) === record.targetIdentity);
    }
    sourceLocation(id, observedCwd, observedEnvironmentId) {
        const session = handoffSessions(this.ctx).get(SessionId(id));
        const execution = (session && this.ctx.get('workingDirectory', false)?.get(session)) ?? observedCwd;
        if (!execution)
            return undefined;
        const placement = transferPlacement(this.ctx, SessionId(id), execution, observedEnvironmentId);
        if (!placement)
            return undefined;
        return {
            workspaceId: placement.workspaceId,
            sourceCwd: placement.cwd,
            ...(placement.environmentKey && { environmentKey: placement.environmentKey }),
            ...(placement.cwd !== execution && { sourceExecutionCwd: execution }),
        };
    }
    sourceStillLocated(record, cwd, environmentId) {
        const current = this.sourceLocation(record.sourceSessionId, cwd, environmentId);
        return (current?.workspaceId === record.workspaceId &&
            current.sourceCwd === record.sourceCwd &&
            current.environmentKey === record.environmentKey &&
            current.sourceExecutionCwd === record.sourceExecutionCwd);
    }
    async close() {
        this.closed = true;
        await Promise.allSettled(this.requests.values());
    }
    async action(sessionId, command, authorize, principal) {
        authorize(sessionId);
        if (this.closed)
            throw changedSession();
        // Reject older picker clients before a model request or a transfer record can be created.
        if (command.kind === 'begin' && command.automatic)
            throw invalid();
        if (command.id !== undefined && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(command.id))
            throw invalid();
        if ((command.kind === 'save' || command.kind === 'send') &&
            (command.document.length > 65536 || command.instruction.length > 32768))
            throw invalid();
        const known = this.store.readHandoff(sessionId, command.id);
        if (!known && command.kind === 'status' && !command.id)
            return null;
        const key = known?.sourceSessionId ?? sessionId;
        const operation = (this.requests.get(key) ?? Promise.resolve())
            .catch(() => undefined)
            .then(async () => {
            const allowed = (session) => {
                if (this.closed)
                    throw changedSession();
                authorize(session);
            };
            allowed(sessionId);
            const current = this.store.readHandoff(sessionId, command.id);
            if (!current) {
                if (command.kind === 'status')
                    return null;
                if (command.kind !== 'begin')
                    throw changedSession();
                return this.begin(sessionId, command, allowed, principal);
            }
            allowed(current.sourceSessionId);
            if (current.destinationSessionId)
                allowed(current.destinationSessionId);
            if (command.kind === 'begin' &&
                (current.sourceSessionId !== sessionId ||
                    current.target.provider !== command.target.provider ||
                    current.target.model !== command.target.model ||
                    current.target.reasoningEffort !== command.target.reasoningEffort))
                throw invalid();
            if (current.automatic && (current.phase === 'summarizing' || current.phase === 'draft'))
                return this.interruptLegacyHandoff(current);
            if (command.kind === 'cancel') {
                if (current.phase === 'draft' && command.revision !== current.revision)
                    throw staleDraft();
                return this.cancel(current, allowed);
            }
            if (command.kind === 'save' || command.kind === 'send') {
                if (current.phase !== 'draft')
                    return current;
                // Consent belongs to this delivery, never to a draft restored in another window.
                const allowHistory = command.kind === 'send' && this.historyEnabled() && command.allowHistory;
                if (current.revision !== command.revision) {
                    if (command.kind === 'save' &&
                        current.document === command.document &&
                        current.allowHistory === allowHistory &&
                        current.instruction === command.instruction)
                        return current;
                    throw staleDraft();
                }
                const edited = {
                    ...current,
                    document: command.document,
                    instruction: command.instruction,
                    allowHistory,
                };
                return command.kind === 'save' ? this.store.writeHandoff(edited) : this.send(edited, allowed, principal);
            }
            return this.refresh(current, allowed);
        });
        this.requests.set(key, operation);
        try {
            const record = await operation;
            if (!record)
                return null;
            authorize(record.sourceSessionId);
            // An edited draft can contain private input from the destination even after it disappears.
            if (record.destinationSessionId)
                authorize(record.destinationSessionId);
            const result = view(record);
            return this.historyEnabled() ? result : { ...result, allowHistory: false, historyToolDisabled: true };
        }
        finally {
            if (this.requests.get(key) === operation)
                this.requests.delete(key);
        }
    }
    async begin(sessionId, command, authorize, principal) {
        let previous = this.store.readHandoff(sessionId);
        if (previous?.sourceSessionId === sessionId &&
            (previous.phase === 'draft' || (previous.automatic && previous.phase === 'summarizing'))) {
            if (previous.destinationSessionId)
                authorize(previous.destinationSessionId);
            previous = await this.refresh(previous, authorize);
        }
        if (previous?.sourceSessionId === sessionId && ['summarizing', 'draft'].includes(previous.phase))
            throw changedSession();
        const targetIdentity = this.profileIdentity(command.target.provider);
        const agent = await mainAgent(this.ctx, sessionId);
        const initialProvider = agent.session.requestHeader()?.config.provider;
        const sourceIdentity = initialProvider === undefined ? null : this.profileIdentity(initialProvider);
        const initialScope = transferLocation(this.ctx, agent.session, 'execution');
        if (agent.status !== 'idle' || !initialScope)
            throw changedSession();
        let inputBudget;
        const target = await checkHandoffModel(this.ctx, command.target, (window) => {
            inputBudget = handoffInputBudget(window);
        });
        return agent.runMaintenance(async (signal) => {
            const env_2 = { stack: [], error: void 0, hasError: false };
            try {
                const observed = __addDisposableResource(env_2, await observeHandoffSession(this.ctx, agent.id, signal), false);
                const events = await readObservedEvents(observed);
                const source = agent.session.requestHeader()?.config;
                const active = agent.model.current() ?? source;
                const through = events.findLast((e) => e.type === 'turn/end' && e.data.reason.kind === 'completed')?.seq;
                if (!currentHandoffAgent(this.ctx, agent, observed) ||
                    !handoffInboxReady(agent, true) ||
                    !source ||
                    !active ||
                    through === undefined ||
                    active.provider !== source.provider ||
                    active.model !== source.model ||
                    source.provider === target.provider ||
                    source.provider !== initialProvider ||
                    (!sourceIdentity && !targetIdentity) ||
                    this.profileIdentity(source.provider) !== sourceIdentity ||
                    this.profileIdentity(target.provider) !== targetIdentity)
                    throw changedSession();
                signal.throwIfAborted();
                authorize(sessionId);
                const location = this.sourceLocation(sessionId, observedWorkingDirectory(observed.header, events), observedEnvironment(events));
                const launchScope = transferLocation(this.ctx, agent.session, 'execution');
                if (!location || !sameTransferLocation(launchScope, initialScope))
                    throw changedSession();
                const record = this.store.writeHandoff({
                    id: command.id,
                    sourceSessionId: sessionId,
                    sourceProvider: source.provider,
                    sourceModel: source.model,
                    sourceIdentity,
                    targetIdentity,
                    ...location,
                    // Changing the environment's first directory never moves an existing
                    // session. Only carry over an actual working-directory override.
                    ...(location.sourceExecutionCwd &&
                        location.sourceExecutionCwd !== agent.session.header.cwd && {
                        destinationWorktree: location.sourceExecutionCwd,
                    }),
                    destinationSessionId: null,
                    requestedDestinationId: 'session-' + randomUUID(),
                    throughSeq: through,
                    target: command.target,
                    phase: 'summarizing',
                    document: '',
                    instruction: '',
                    locale: command.locale,
                    allowHistory: false,
                    revision: 0,
                });
                agent.followup(createUserMessage({
                    source: {
                        kind: 'acp-handoff',
                        part: 'summary',
                        operationId: record.id,
                        automatic: true,
                        launchIdentity: record.sourceIdentity,
                        launchScope: initialScope,
                        ...(principal && { principal }),
                    },
                    content: [{ type: 'text', text: summaryPrompt(record.locale, inputBudget) }],
                }));
                await handoffSessions(this.ctx).flush(agent.session);
                return record;
            }
            catch (e_2) {
                env_2.error = e_2;
                env_2.hasError = true;
            }
            finally {
                __disposeResources(env_2);
            }
        });
    }
    interruptLegacyHandoff(record) {
        return this.store.writeHandoff({ ...record, phase: 'interrupted', allowHistory: false });
    }
    async refresh(record, authorize) {
        const env_3 = { stack: [], error: void 0, hasError: false };
        try {
            if (record.automatic && (record.phase === 'summarizing' || record.phase === 'draft'))
                return this.interruptLegacyHandoff(record);
            if (record.destinationSessionId && (record.phase === 'draft' || record.phase === 'queued')) {
                if (await this.destinationGone(record.destinationSessionId)) {
                    authorize(record.sourceSessionId);
                    authorize(record.destinationSessionId);
                    return this.store.writeHandoff({
                        ...record,
                        phase: 'interrupted',
                        destinationUnavailable: true,
                        allowHistory: false,
                    });
                }
            }
            if (record.phase !== 'summarizing' && record.phase !== 'queued')
                return record;
            const source = record.phase === 'summarizing';
            const id = source ? record.sourceSessionId : record.destinationSessionId;
            const part = source ? 'summary' : 'delivery';
            const query = this.ctx.get('sessionQuery', false);
            if (!query)
                throw changedSession();
            const observed = __addDisposableResource(env_3, await query.observeSession(SessionId(id), { projectionMode: 'none' }), false);
            if (observed.header.id !== id)
                throw changedSession();
            // A status poll needs only the receipt. Read earlier placement changes once on completion.
            const from = source ? record.throughSeq + 1 : 0;
            const tail = await readObservedEvents(observed, from);
            const receipt = handoffReceipt(tail, record.id, part);
            authorize(record.sourceSessionId);
            if (!source)
                authorize(id);
            // The inbox may have drained, or a directory may have changed, while
            // loading the cut. Let the next status poll settle the durable receipt.
            if (Number(observed.data.seq) !== observedLength(observed))
                return record;
            if (!receipt.ended) {
                const live = this.ctx.get('agents', false)?.get(SessionId(id));
                if (!live || (!pending(live, record.id, part) && live.status === 'idle'))
                    return this.store.writeHandoff({ ...record, phase: 'interrupted' });
                return record;
            }
            if (!receipt.ok || (source && (!receipt.text || receipt.text.length > 65536)))
                return this.store.writeHandoff({ ...record, phase: 'interrupted' });
            if (!source)
                return this.store.writeHandoff({ ...record, phase: 'completed' });
            const prior = await readObservedEvents(observed, 0, from);
            authorize(record.sourceSessionId);
            if (Number(observed.data.seq) !== observedLength(observed))
                return record;
            const events = [...prior, ...tail];
            const observedCwd = observedWorkingDirectory(observed.header, events);
            const environmentId = observedEnvironment(events);
            if (!this.sameProfiles(record) || !this.sourceStillLocated(record, observedCwd, environmentId))
                return this.store.writeHandoff({ ...record, phase: 'interrupted', document: receipt.text });
            if (record.creationAttempted && (await this.destinationGone(record.requestedDestinationId))) {
                authorize(record.sourceSessionId);
                return this.store.writeHandoff({ ...record, phase: 'interrupted', document: receipt.text });
            }
            let destination;
            try {
                destination = await createHandoffDestination(this.ctx, record.sourceSessionId, view(record).target, record.requestedDestinationId, (id) => {
                    authorize(record.sourceSessionId);
                    if (!this.sameProfiles(record) || !this.sourceStillLocated(record, observedCwd, environmentId))
                        throw changedSession();
                    if (id)
                        authorize(id);
                }, {
                    existingOnly: record.creationAttempted === true,
                    ...(record.destinationWorktree && { destinationWorktree: record.destinationWorktree }),
                    beforeCreate: () => {
                        record = this.store.writeHandoff({ ...record, creationAttempted: true });
                    },
                });
            }
            catch (error) {
                const worktreeUnavailable = record.destinationWorktree !== undefined &&
                    (error instanceof HandoffWorktreeChanged ||
                        (error instanceof HarnessError && error.code === 'WORKING_DIRECTORY_NOT_FOUND'));
                if (!(error instanceof UnlistedHandoffModel) && !worktreeUnavailable)
                    throw error;
                authorize(record.sourceSessionId);
                return this.store.writeHandoff({ ...record, phase: 'interrupted', document: receipt.text });
            }
            authorize(destination);
            const ready = { ...record, destinationSessionId: destination, document: receipt.text };
            if (!this.sameProfiles(ready))
                return this.store.writeHandoff({ ...ready, phase: 'interrupted' });
            return this.store.writeHandoff({ ...ready, phase: 'draft' });
        }
        catch (e_3) {
            env_3.error = e_3;
            env_3.hasError = true;
        }
        finally {
            __disposeResources(env_3);
        }
    }
    async destinationGone(id) {
        const target = SessionId(id);
        const registry = handoffWorkspaces(this.ctx);
        if (!registry)
            throw changedSession();
        if (registry.archivedSessionIds.includes(target))
            return true;
        const live = handoffSessions(this.ctx);
        if (live.get(target))
            return false;
        const storage = this.ctx.get('sessionPersistence', false);
        if (!storage)
            throw changedSession();
        const stored = await storage.stat(target);
        return registry.archivedSessionIds.includes(target) || (!stored && !live.get(target));
    }
    async cancel(record, authorize) {
        if (record.phase !== 'summarizing' && record.phase !== 'draft')
            return record;
        const agent = record.phase === 'summarizing' ? this.ctx.get('agents', false)?.get(SessionId(record.sourceSessionId)) : undefined;
        const queued = agent && pending(agent, record.id, 'summary');
        let running = false;
        if (agent && !queued) {
            // Commands are serialized per source. If the summary advances while its
            // receipt loads, recheck the new cut before recording a terminal state.
            // A continuously changing session must stay cancellable on a later attempt.
            for (let attempt = 0;; attempt++) {
                const env_4 = { stack: [], error: void 0, hasError: false };
                try {
                    const observed = __addDisposableResource(env_4, await observeHandoffSession(this.ctx, agent.id), false);
                    const tail = await readObservedEvents(observed, record.throughSeq + 1);
                    authorize(record.sourceSessionId);
                    if (currentHandoffAgent(this.ctx, agent, observed)) {
                        running = handoffReceipt(tail, record.id, 'summary').active;
                        break;
                    }
                    if (attempt > 0 || !currentHandoffAgent(this.ctx, agent))
                        throw changedSession();
                }
                catch (e_4) {
                    env_4.error = e_4;
                    env_4.hasError = true;
                }
                finally {
                    __disposeResources(env_4);
                }
            }
        }
        authorize(record.sourceSessionId);
        const cancelled = this.store.writeHandoff({
            ...record,
            phase: 'cancelled',
            document: '',
            instruction: '',
            allowHistory: false,
        });
        if (agent) {
            if (queued)
                agent.inbox.remove(queued.id);
            else if (running)
                agent.cancel({ kind: 'hook', reason: 'acp-handoff-cancelled' }, { keepInbox: true });
            await handoffSessions(this.ctx).flush(agent.session);
        }
        return cancelled;
    }
    async send(record, authorize, principal) {
        const id = record.destinationSessionId;
        if (!id || !record.document.trim())
            throw invalid();
        const requireProfiles = () => {
            if (!this.sameProfiles(record))
                throw new RemoteError('session/model-unavailable', 'The Agent configuration changed. Select the destination again.', { provider: record.target.provider, model: record.target.model });
        };
        requireProfiles();
        const agent = await mainAgent(this.ctx, id);
        const target = view(record).target;
        if (agent.status !== 'idle')
            throw changedSession();
        return agent.runMaintenance(async (signal) => {
            const env_5 = { stack: [], error: void 0, hasError: false };
            try {
                let inputBudget;
                await checkHandoffModel(this.ctx, target, (window) => {
                    inputBudget = handoffInputBudget(window);
                });
                // A checkout may have disappeared while the draft was open. DSH recovers its own
                // directory on ensure; never deliver the document to that replacement directory.
                const directories = this.ctx.get('workingDirectory', false);
                if (record.destinationWorktree && !directories)
                    throw changedSession();
                const verifiedWorktree = record.destinationWorktree && (await directories.ensure(agent, signal));
                const origin = __addDisposableResource(env_5, await observeHandoffSession(this.ctx, SessionId(record.sourceSessionId), signal), false);
                const sourceEvents = await readObservedEvents(origin);
                const observed = __addDisposableResource(env_5, await observeHandoffSession(this.ctx, agent.id, signal), false);
                const events = await readObservedEvents(observed);
                const current = agent.model.current();
                requireProfiles();
                signal.throwIfAborted();
                authorize(record.sourceSessionId);
                authorize(id);
                if (!currentHandoffAgent(this.ctx, agent, observed) ||
                    origin.header.id !== record.sourceSessionId ||
                    Number(origin.data.seq) !== observedLength(origin))
                    throw changedSession();
                if (!hasLocalToolHost(this.ctx, agent.session) ||
                    !hasLocalToolHost(this.ctx, record.sourceSessionId, origin.data)) {
                    // Send may beat the editor's debounced save. Keep the exact edits
                    // in the current draft without queuing a message or granting history.
                    this.store.writeHandoff({ ...record, allowHistory: false });
                    throw new RemoteError('session/agent-busy', transferHostError(this.ctx).message, {
                        reason: 'HANDOFF_EXECUTION_HOST',
                    });
                }
                if (verifiedWorktree !== record.destinationWorktree)
                    return this.store.writeHandoff({ ...record, phase: 'interrupted', allowHistory: false });
                const launchScope = executionLocation(handoffPlacement(record), record.destinationWorktree);
                if (!this.sourceStillLocated(record, observedWorkingDirectory(origin.header, sourceEvents), observedEnvironment(sourceEvents)) ||
                    !sameTransferLocation(transferLocation(this.ctx, agent.session, 'execution'), launchScope) ||
                    !handoffInboxReady(agent, record.destinationWorktree !== undefined) ||
                    current?.provider !== target.provider ||
                    current.model !== target.model ||
                    current.reasoningEffort !== target.reasoningEffort ||
                    events.some((e) => e.type === 'turn/start'))
                    throw changedSession();
                if (!this.historyEnabled())
                    record = { ...record, allowHistory: false };
                const delivery = deliveryPrompt(record);
                if (inputBudget !== undefined && Buffer.byteLength(delivery) > inputBudget) {
                    // Send can beat the editor's debounced save. Keep the exact edits durable for retry.
                    const saved = this.store.writeHandoff({ ...record, allowHistory: false });
                    throw new RemoteError('dsh-acp/handoff-budget', 'Shorten the handoff document or the current request.', {
                        revision: saved.revision,
                    });
                }
                // This decision is committed before the real first input. A crash between the two leaves a
                // visible interrupted operation; an unknown delivery must never be billed a second time.
                const queued = this.store.writeHandoff({ ...record, phase: 'queued' });
                agent.followup(createUserMessage({
                    source: {
                        kind: 'acp-handoff',
                        part: 'delivery',
                        operationId: record.id,
                        automatic: true,
                        launchIdentity: record.targetIdentity,
                        launchScope,
                        ...(principal && { principal }),
                    },
                    content: [{ type: 'text', text: delivery }],
                }));
                await handoffSessions(this.ctx).flush(agent.session);
                // Prepare scoped history while maintenance still holds the destination's first step.
                if (queued.allowHistory) {
                    try {
                        await this.ctx.parallel('dsh-acp/handoff-delivered', agent, signal);
                    }
                    catch {
                        this.ctx.logger.warn('Cannot prepare the handoff history tool for the destination.');
                    }
                }
                return queued;
            }
            catch (e_5) {
                env_5.error = e_5;
                env_5.hasError = true;
            }
            finally {
                __disposeResources(env_5);
            }
        });
    }
    /** Verify delivery even when a restored destination currently uses another provider. */
    async historyCandidateFor(destinationId) {
        if (this.closed || !this.historyEnabled())
            return undefined;
        const record = this.store.readHandoff(destinationId, undefined, true);
        if (!record?.allowHistory ||
            record.automatic ||
            record.destinationSessionId !== destinationId ||
            !this.sameProfiles(record) ||
            (record.phase !== 'queued' && record.phase !== 'completed'))
            return undefined;
        const agent = this.ctx.get('agents', false)?.get(SessionId(destinationId));
        if (!agent)
            return undefined;
        if (record.phase === 'queued') {
            const env_6 = { stack: [], error: void 0, hasError: false };
            try {
                const observed = __addDisposableResource(env_6, await observeHandoffSession(this.ctx, agent.id), false);
                const events = await readObservedEvents(observed);
                if (observed.header.id !== agent.id || !handoffReceipt(events, record.id, 'delivery').accepted)
                    return undefined;
            }
            catch (e_6) {
                env_6.error = e_6;
                env_6.hasError = true;
            }
            finally {
                __disposeResources(env_6);
            }
        }
        const { id, revision } = record;
        return {
            grant: {
                sourceSessionId: record.sourceSessionId,
                sourceCwd: record.sourceCwd,
                ...(record.environmentKey && { environmentKey: record.environmentKey }),
                ...(record.destinationWorktree && { destinationWorktree: record.destinationWorktree }),
                ...(record.sourceExecutionCwd && { sourceExecutionCwd: record.sourceExecutionCwd }),
                throughSeq: record.throughSeq,
                ...(record.workspaceId && { workspaceId: record.workspaceId }),
            },
            // The delivery receipt is durable. Check everything that can change before
            // reusing it, including a revised/withdrawn grant and a replaced Agent CLI.
            isCurrent: () => {
                if (this.closed || !this.historyEnabled() || this.ctx.get('agents', false)?.get(agent.id) !== agent)
                    return false;
                const current = this.store.readHandoff(destinationId, undefined, true);
                const selection = agent.model.current();
                return (current?.id === id &&
                    current.revision === revision &&
                    selection?.provider === current.target.provider &&
                    selection.model === current.target.model &&
                    this.sameProfiles(current));
            },
        };
    }
    async historyFor(destinationId) {
        const candidate = await this.historyCandidateFor(destinationId);
        return candidate?.isCurrent() ? candidate.grant : undefined;
    }
}
//# sourceMappingURL=service.js.map