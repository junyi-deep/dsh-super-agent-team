function runtimeView(adapter, sid) {
  const session = adapter?.sessionOf(sid)
  const owner = session?.identity ?? session
  if (!owner) return null
  const runtime = adapter.runtimeForSession(sid)
  if (!runtime) return adapter.satLastTurns?.get(owner) ?? null
  if (adapter.runtimeOwners.get(runtime) !== owner) return null
  const { used, size } = runtime.contextUsage ?? {}
  const live = runtime.connection?.isTransportAvailable === true && !runtime.cancelledSessionRefreshPending
  const turn = runtime.promptActive
    ? runtime.promptSignal?.aborted
      ? 'stopping'
      : 'running'
    : (runtime.satTurn ?? 'idle')
  return {
    turn,
    followup: runtime.satFollowup ?? 'none',
    steering: live && runtime.canSteer === true && turn !== 'stopping' && !runtime.activeReview?.satCommand,
    compact:
      live && !!runtime.nativeCommands?.commands.some((c) => c.name === 'compact' || c.name === '/compact'),
    ...(Number.isSafeInteger(size) && size > 0 && Number.isSafeInteger(used) && used >= 0
      ? { usage: { used, size } }
      : {}),
    ...(runtime.satCompaction && { compaction: runtime.satCompaction }),
  }
}
import { childService } from "../subagent/bridge-children.mjs";
import { publishColdChild } from "../subagent/external-projector.js";
import { ClaudeSettings } from './claude-settings.mjs';
/** Live ACP routes derived from native volatile plugin configuration. */
/// <reference types="node" />
import { ACP_SUPPORT_EXPORT_ROW_LIMIT } from "../../contract/diagnostics.js";
import { localProfileFileTools, openCodeProjectToolSelection } from "./local-profile-file-tools.js";
import { installCreateAgentSession } from "../tools/create-agent-session.js";
import { currentHostVersionMismatch } from "./host-version.js";
import { hostLocale } from "./host-locale.js";
import { installInheritedModelSelection } from "./inherited-model-selection.js";
import { installDelegationPolicy } from "./delegation-policy.js";
import { resolveTerminalJobs } from "./terminal-jobs.js";
import { Context } from '@deepseek-ai/cordis';
import { createDshToolBridge, createDshToolBridgeKey } from "../tools/bridge.js";
import { installSessionQueryGuard } from "../tools/session-query-guard.js";
import { installStepToolAdmissions } from "../tools/step-tool-admissions.js";
import { ensureHostLiveDiagnostics } from "./live-diagnostics.js";
import { ensureHostContinuity } from "./host-continuity.js";
import { acpAgentIdFromRoute, acpRouteId, retiredAgentReason } from "../../domain/session/agent-config.js";
import { createTeamManagement } from "../teams/management.js";
import { ApprovalReviewIntents } from "../subagent/approval-intent.js";
import { createApprovalChildrenReader, PendingChildApprovals } from "../subagent/approval-children.js";
import { createAcpLogger } from "../../domain/observability/logging.js";
import { installExternalAgentContext } from "./external-agent-context.js";
import { externalAgentApproval } from "./external-agent-approval.js";
import { externalAgentPermissionQuestions } from "./external-agent-questions.js";
import { AcpProfileAdapter } from "./profile-adapter.js";
import { sameReasoningDefaults } from "./profile-models.js";
import { installWorkingDirectoryGuard } from "./working-directory-guard.js";
import { changedSession } from "../handoff/destination.js";
import { isSafeSessionId } from "../../persistence/sidecar-values.js";
import { installSessionDeletion } from "./session-deletion.js";
import { installAcpForkTools } from "./fork-tools.js";
import { historyRepairError, repairHiddenAcpSessions } from "./repair-hidden-sessions.js";
import { reviewIdentity } from "../../domain/session/review-identity.js";
import { ACP_PROFILE_INSTANCE, profileLaunchIdentityHash } from "../../domain/session/launch-fingerprint.js";
import { installAcpSidecar } from "../../persistence/sidecar.js";
import { StoragePreference } from "../../persistence/storage-preference.js";
import { AcpSessionFacts, acpSessionView, sessionFactsReader } from "./session-facts.js";
import { resolveSubprocessSeam } from "./subprocess.js";
import { AcpRemoteService } from "../../remote/service.js";
import { AcpHandoffs } from "../handoff/service.js";
import { acpDeclaredModelRoute } from "../../contract/model-selection.js";
import { HandoffPickerDefault } from "../handoff/picker-default.js";
import { auditTimelineRowOf } from "./audit-row.js";
import { projectApprovalReviewPage } from "./review-history.js";
import { installAcpBackendGuard } from "./backend-guard.js";
import { installSessionReferenceGuard } from "./session-reference-guard.js";
import { NamedModelSteps } from "./named-model-compaction.js";
import { retryModelSwitchInput } from "./retry-model-switch-input.js";
import { createNativeForkRegistrar } from "./native-fork.js";
import { installExternalChildCatalog } from "../subagent/catalog-publication.js";
import { ExternalSubagentProjector } from "../subagent/external-projector.js";
/** A same-id reinstall rotates the installation identity. Keep that identity and
 * all launch inputs on the Host. A storage error must not imply a safe match. */
export async function bindingOwnerOf(sessionId, installations, sidecar, headerProvider) {
    if (!isSafeSessionId(sessionId))
        return undefined;
    const lookup = await sidecar.readLatestBinding(sessionId);
    // An old header identifies the route, never its installation. Falling back
    // to that name alone would unblock a draft before the Host rejects the send.
    if (lookup?.status === 'outdated' && installations.size) {
        const profile = acpAgentIdFromRoute(headerProvider() ?? '');
        if (profile && installations.has(profile))
            throw new Error('Cannot verify the reinstalled Agent binding');
    }
    if (lookup?.status !== 'ok')
        return undefined;
    const { provider, profileId, launchFingerprint, agentSessionId, generation } = lookup.binding;
    const installation = installations.get(profileId);
    if (!installation || installation === launchFingerprint.profileInstance)
        return { provider };
    // Only an explicit, durable reset can abandon this exact old binding.
    const reset = await sidecar.readRecoveryState(sessionId);
    if (reset?.kind === 'healthy' &&
        reset.lastUserAction === 'rebind-blank' &&
        reset.provider === provider &&
        reset.acpSessionId === agentSessionId &&
        reset.generation === generation + 1)
        return { provider };
    return { provider, replacedAgent: true };
}
/**
 * Resolve the activity stream's strict read status. A confirmed owned live ACP
 * route with no durable binding returns a temporary pending signal for initial-
 * follow retry; it never grants access. Malformed records remain denied,
 * while storage failures propagate so callers can retry without seeing a false
 * healthy or unauthorized result.
 */
export async function activityReadStatusOf(input) {
    if (input.sidecar === undefined)
        return 'denied';
    if (await input.sidecar.hasDurableActivityOwner(input.sessionId))
        return 'owned';
    const binding = await input.sidecar.readLatestBinding(input.sessionId);
    if (binding !== undefined)
        return 'denied';
    // Include an owner committed between the first owner check and binding read.
    if (await input.sidecar.hasDurableActivityOwner(input.sessionId))
        return 'owned';
    return input.liveProvider !== undefined && input.ownsProvider(input.liveProvider) ? 'binding-pending' : 'denied';
}
/** Compose volatile settlement context over the recovery fact without persisting it. */
export function recoveryViewWithLocalStatus(sessionId, visibleState, localStatus) {
    if (visibleState !== undefined && visibleState.kind !== 'healthy')
        return {
            dshSessionId: visibleState.dshSessionId,
            kind: visibleState.kind,
            cause: visibleState.cause === 'transport-disconnected' && !visibleState.disconnectedDispatchKey
                ? null
                : (visibleState.cause ?? null),
            detail: visibleState.detail ?? null,
            provider: visibleState.provider ?? null,
            acpSessionId: visibleState.acpSessionId ?? null,
            generation: visibleState.generation ?? null,
            interruptedTurnId: visibleState.interruptedTurnId ?? null,
            lastAttemptAt: visibleState.lastAttemptAt ?? null,
            lastUserAction: visibleState.lastUserAction ?? null,
            updatedAt: visibleState.updatedAt,
        };
    if (visibleState === undefined && localStatus === undefined)
        return undefined;
    return {
        dshSessionId: visibleState?.dshSessionId ?? sessionId,
        kind: 'healthy',
        ...(localStatus === undefined ? {} : { localStatus }),
        cause: visibleState?.cause ?? null,
        detail: visibleState?.detail ?? null,
        provider: visibleState?.provider ?? null,
        acpSessionId: visibleState?.acpSessionId ?? null,
        generation: visibleState?.generation ?? null,
        interruptedTurnId: visibleState?.interruptedTurnId ?? null,
        lastAttemptAt: visibleState?.lastAttemptAt ?? null,
        lastUserAction: visibleState?.lastUserAction ?? null,
        updatedAt: visibleState?.updatedAt ?? Date.now(),
    };
}
export { acpSettingsSchema } from "./config.js";
import { checkedReviewModels } from "./llm-stub.js";
import { cliReviewer } from "../../contract/review-cli.js";
import { bindNativeReview, nativeReviewCatalogs } from "./native-review.js";
async function flushClosedParent(store, sessionId, expected, isOpen) {
    // The adapter starts projection just before yielding the terminal chunk.
    // Give the stock AgentLoop a bounded window to append turn/end; publishing a
    // child against an open or replaced parent would assert lineage too early.
    const deadline = Date.now() + 10_000;
    while (isOpen()) {
        if (store.get(sessionId) !== expected || Date.now() >= deadline)
            return false;
        await new Promise((resolve) => {
            setTimeout(resolve, 10);
        });
    }
    if (store.get(sessionId) !== expected)
        return false;
    return await store.flush(expected);
}
/**
 * Route facts captured by the LLM registry at registration time, sorted by
 * provider so a settings document that merely reorders its keys is not
 * mistaken for a route change (llm-pi-ai precedent). `displayName` rides along
 * because the registry snapshots `providerInfo().name` per route: a rename
 * that did not re-register would leave the old label showing.
 */
export function acpRegistrationFacts(agents) {
    return Object.entries(agents)
        .filter(([id, config]) => retiredAgentReason(id, config) === undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([id, config]) => ({ provider: acpRouteId(id), displayName: config.name }));
}
/** Release ACP producers alongside native jobs during owner-scope disposal.
 * session/disposed follows that scope's cleanup, so waiting for it alone
 * deadlocks when jobs are still waiting for the Agent process to stop. */
export function installAcpSessionRuntimeCleanup(ctx, disposeSession) {
    const owners = new Map();
    const pendingCleanups = new Map();
    function stop(agent) {
        const identity = agent.session;
        const pending = pendingCleanups.get(identity);
        if (pending)
            return pending;
        const operation = Promise.resolve().then(() => disposeSession({ id: agent.id, identity }));
        pendingCleanups.set(identity, operation);
        const release = () => {
            pendingCleanups.delete(identity);
        };
        void operation.then(release, release);
        return operation;
    }
    // Stop can accompany archive or precede a failed delete. Retain the
    // owner hook so that a resumed session still gets its eventual cleanup.
    ctx.on('workspace/session-stop', async ({ sessionIds }) => {
        if (closed)
            return;
        const ids = new Set(sessionIds);
        const results = await Promise.allSettled([...owners.keys()].filter((agent) => ids.has(agent.id)).map(stop));
        const errors = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
        if (errors.length)
            throw new AggregateError(errors, 'Could not release ACP sessions');
    });
    let closed = false;
    let closing;
    const attach = (agent) => {
        if (closed || owners.has(agent))
            return;
        const detach = agent.ctx.effect(() => () => stop(agent).finally(() => owners.delete(agent)), 'ACP session runtime owner cleanup');
        owners.set(agent, detach);
    };
    ctx.on('agent/created', ({ agent }) => {
        attach(agent);
        return undefined;
    });
    // A plugin can be enabled after the owner was created.
    for (const agent of ctx.get('agents', false)?.list() ?? [])
        attach(agent);
    ctx.on('session/disposed', disposeSession);
    return () => {
        if (closing !== undefined)
            return closing;
        closed = true;
        return (closing = (async () => {
            const failures = new Set();
            const detaching = [...owners.values()].map(async (detach) => {
                await detach();
            });
            // Cordis detachers are single-shot. A second call does not join an
            // owner-initiated cleanup, so retain and await its actual operation.
            while (detaching.length > 0 || pendingCleanups.size > 0) {
                const results = await Promise.allSettled([...detaching.splice(0), ...pendingCleanups.values()]);
                for (const result of results)
                    if (result.status === 'rejected')
                        failures.add(result.reason);
            }
            owners.clear();
            if (failures.size > 0)
                throw new AggregateError([...failures], 'ACP session runtime cleanup failed');
        })());
    };
}
/** Keep ACP routes synchronized with Loader-owned volatile Agent configuration. */
export async function installInstalledProfileRegistry(ctx, config, options = {}) {
    ensureHostLiveDiagnostics(ctx);
    const continuity = ensureHostContinuity(ctx);
    const executionFacts = await ctx.plugin(AcpSessionFacts);
    ctx.fiber.assertActive();
    const registrations = new Map();
    let routeGenerations = new Map();
    const ownsProvider = (provider) => {
        const id = acpAgentIdFromRoute(provider);
        return id !== undefined && registrations.has(id);
    };
    const isForeignProvider = (provider) => !ownsProvider(provider) && ctx.llm.listProviders().some((row) => row.id === provider);
    const delegationPolicy = installDelegationPolicy(ctx, config, ownsProvider);
    installAcpForkTools(ctx, ownsProvider);
    const readFacts = sessionFactsReader(ctx);
    const readToolAdmission = installStepToolAdmissions(ctx);
    const toolBridgeKey = createDshToolBridgeKey(readToolAdmission);
    let disposed = false;
    const log = createAcpLogger(ctx.logger);
    const sidecar = installAcpSidecar(ctx, continuity.uncommittedWithdrawals);
    const sessionDeletion = sidecar && installSessionDeletion(ctx, sidecar);
    const storage = options.installRemote && sidecar ? new StoragePreference(sidecar.root) : undefined;
    if (storage) {
        try {
            await storage.runScheduled();
        }
        catch {
            ctx.logger.warn('ACP storage maintenance status could not be read or saved.');
        }
        ctx.fiber.assertActive();
    }
    const historyRepair = sidecar &&
        ctx.inject(['sessionPersistence', 'sessionProjectionCache', 'sessionData', 'sessionController'], (scope) => {
            const signal = scope.fiber.signal;
            void scope.fiber.task(async () => {
                try {
                    await repairHiddenAcpSessions(scope, sidecar, signal);
                }
                catch (error) {
                    if (!signal.aborted)
                        scope.logger.warn(`Could not check historical ACP sessions [error=${historyRepairError(error)}].`);
                }
            });
        });
    const currentProfileIdentity = (id) => routeGenerations.get(acpRouteId(id))?.identity;
    const stopCreates = sidecar?.independentSessions &&
        installCreateAgentSession(ctx, sidecar.independentSessions, () => [...registrations.keys()], currentProfileIdentity, () => config.createAgentSessionTool?.get() !== false);
    const profileAdapters = new Map();
    ctx.provide('agentBridgeRuntime', {
        read(sid, provider) {
            const profile = acpAgentIdFromRoute(provider);
            return profile === undefined ? null : runtimeView(profileAdapters.get(profile), sid);
        }
    });
    ctx.provide('agentBridgeChildren', childService(profileAdapters, sidecar));
    const namedSteps = new NamedModelSteps();
    const reviewIntents = new ApprovalReviewIntents(ctx);
    const canSwitchNamedModel = (provider) => {
        const profile = acpAgentIdFromRoute(provider);
        return profile !== undefined && profileAdapters.get(profile)?.supportsNamedModelSwitch(provider) === true;
    };
    if (sidecar !== undefined)
        installAcpBackendGuard(ctx, {
            namedSteps,
            sidecar,
            ownsProvider,
            canSwitchNamedModel,
            confirmModelSwitch: async (profileId, sessionId, owner, binding, target, signal, requireKnownAgent) => {
                const adapter = profileAdapters.get(profileId);
                if (adapter === undefined)
                    throw new Error('The selected ACP Agent is no longer available.');
                return await adapter.confirmModelSwitch(sessionId, owner, binding, target, signal, requireKnownAgent);
            },
        });
    installSessionReferenceGuard(ctx, ownsProvider);
    installSessionQueryGuard(ctx, ownsProvider);
    // The additive composition has no AgentLoop constructor to hand this seam
    // down. Resolve the host-owned service at the composition boundary instead;
    // keeping the explicit option is useful for isolated tests and embedders.
    const subprocess = options.subprocess ?? resolveSubprocessSeam(ctx);
    const localExecution = subprocess.ok && subprocess.seam?.localExecution === true;
    const holder = ctx;
    const sessionStore = typeof holder.get === 'function'
        ? holder.get('sessions')
        : undefined;
    let externalSubagentProjector;
    const projectionOwners = new Set();
    const persistenceFiber = sidecar === undefined
        ? undefined
        : ctx.inject(['sessionPersistence', 'sessions', 'sessionProjections'], (childCtx) => {
            if (disposed)
                return;
            const persistence = childCtx.sessionPersistence;
            let publishChild;
            const catalog = sessionStore === undefined
                ? undefined
                : childCtx.plugin({
                    name: 'dsh-acp-external-child-catalog',
                    apply(catalogCtx) {
                        publishChild = installExternalChildCatalog(catalogCtx, sessionStore, sidecar);
                    },
                });
            const projector = new ExternalSubagentProjector(persistence, sidecar, catalog === undefined
                ? undefined
                : async (header, label) => {
                    await catalog.await();
                    if (publishChild === undefined)
                        throw new Error('ACP_SUBAGENT_CATALOG_UNAVAILABLE');
                    if (header.parentSession?.startsWith('session-dsh-acp-') && !sessionStore.get(header.parentSession))
                        await publishColdChild(sidecar, persistence, header, label);
                    else
                        await publishChild(header, label);
                }, (id) => childCtx.sessions.get(id) !== undefined);
            childCtx.on('workspace/session-deleted', ({ sessionIds }) => projector.discardUnpublished(sessionIds).catch(() => {
                childCtx.logger.warn('ACP could not verify unpublished subagent records. Cleanup will retry on restart.');
            }));
            projectionOwners.add(projector);
            externalSubagentProjector = projector;
            void projector
                .repairInterrupted()
                .then((summary) => {
                if (summary.repaired > 0 || summary.conflicted > 0) {
                    log.info(`dsh-acp: external subagent projection recovery completed (repaired=${summary.repaired}, conflicted=${summary.conflicted})`, {
                        operation: 'subagent-projection-repair',
                        result: summary.conflicted > 0 ? 'conflict' : 'ok',
                    });
                }
            })
                .catch((error) => {
                log.warn(`dsh-acp: external subagent projection recovery failed: ${error instanceof Error ? error.message : String(error)}`, { operation: 'subagent-projection-repair', result: 'error' });
            });
            childCtx.effect(function* () {
                // Keep the exact catalog fiber registered while accepted transactions finish.
                if (catalog !== undefined)
                    yield catalog.dispose;
                yield childCtx.effect(() => async () => {
                    if (externalSubagentProjector === projector)
                        externalSubagentProjector = undefined;
                    await projector.close();
                    projectionOwners.delete(projector);
                });
            }, 'dsh-acp: drain external subagent projector before catalog disposal');
        });
    let attachments;
    try {
        attachments = holder.get('attachments');
    }
    catch {
        attachments = undefined;
    }
    // Resolve these host-owned services lazily. The provider composition can be
    // mounted before userQuestions/agents, and a live Agent must be looked up for
    // every interactive request so DSH remains the lifecycle and audit owner.
    const pendingChildApprovals = new PendingChildApprovals();
    const resolveNativeQuestions = (dshSessionId) => {
        let userQuestions;
        let approval;
        let agents;
        try {
            userQuestions = ctx.userQuestions;
        }
        catch {
            /* optional seam */
        }
        try {
            agents = ctx.agents;
        }
        catch {
            /* optional seam */
        }
        try {
            userQuestions ??= holder.get('userQuestions');
        }
        catch {
            /* optional seam */
        }
        try {
            approval = holder.get('approval');
        }
        catch {
            /* optional seam */
        }
        try {
            agents ??= holder.get('agents');
        }
        catch {
            /* optional seam */
        }
        if (agents === undefined || agents.get(dshSessionId) === undefined)
            return undefined;
        const locale = hostLocale(ctx);
        const requestOwner = agents.get(dshSessionId);
        const getAgent = () => (agents?.get(dshSessionId) === requestOwner ? requestOwner : undefined);
        const isUnattended = () => getAgent() !== undefined && delegationPolicy.unattended(requestOwner);
        if (userQuestions === undefined && approval === undefined && !isUnattended())
            return undefined;
        return {
            isUnattended,
            observeNativeBlocks: (receive) => delegationPolicy.observeNativeBlocks(requestOwner, receive),
            reportBlockedToLead: (text, signal) => delegationPolicy.reportBlockedToLead(requestOwner, text, signal),
            ...(userQuestions === undefined
                ? {}
                : {
                    userQuestions,
                    permissionQuestions: externalAgentPermissionQuestions(ctx, getAgent, userQuestions, locale),
                }),
            ...(approval === undefined
                ? {}
                : {
                    approval: externalAgentApproval(ctx, getAgent, pendingChildApprovals),
                }),
            getAgent,
            onUnavailable: (issue) => {
                if (agents?.get(dshSessionId) !== requestOwner || requestOwner.status !== 'running')
                    return;
                ctx.emit('api-session/error', requestOwner.id, `${issue.message} (${issue.code})`);
            },
            ...(locale === undefined ? {} : { locale }),
        };
    };
    const ledgerStore = sidecar === undefined
        ? {
            begin: async () => {
                throw new Error('ACP sidecar is unavailable; durable dispatch ledger is required');
            },
            settle: async () => {
                throw new Error('ACP sidecar is unavailable; durable dispatch ledger is required');
            },
            read: async () => undefined,
        }
        : {
            begin: (record, previous) => sidecar.beginDispatch(record, previous),
            settle: (sessionId, key) => sidecar.settleDispatch(sessionId, key),
            read: async (sessionId, key) => await sidecar.readDispatch(sessionId, key),
        };
    let agents = {};
    // Desired settings and the last successfully installed snapshot are kept
    // separate. A partially failed registration must never make an old route's
    // closure observe `undefined` just because the settings watcher advanced.
    let activeAgents = {};
    // Adapters are also the owner of provider-composition recovery verbs. Keep
    // this map available before constructing the additive Remote service.
    const retiringProfiles = new Set();
    const closeProfile = (adapter) => {
        const completion = Promise.withResolvers();
        retiringProfiles.add(completion.promise);
        const release = () => {
            retiringProfiles.delete(completion.promise);
        };
        void completion.promise.then(release, release);
        try {
            void adapter.close().then(completion.resolve, completion.reject);
        }
        catch (error) {
            completion.reject(error);
        }
        return completion.promise;
    };
    installWorkingDirectoryGuard(ctx, (profileId) => profileAdapters.get(profileId), isForeignProvider, sidecar === undefined ? undefined : (sessionId) => sidecar.readLatestBinding(sessionId));
    const controlSubscribers = new Map();
    let observedReviewer;
    let stopObservingReviewer;
    const controlsChanged = (sessionId) => {
        for (const notify of controlSubscribers.get(sessionId) ?? [])
            notify();
    };
    // The native picker can change a model (or its effort) without changing
    // provider or starting a prompt. Cordis owns this listener's lifetime.
    ctx.on('session/event', (session, event) => {
        if (event.type === 'turn/start')
            for (const adapter of profileAdapters.values()) adapter.satSettings?.begin(session.id);
        if (event.type !== 'model/selection' || !ownsProvider(event.data.provider))
            return;
        const profile = acpAgentIdFromRoute(event.data.provider);
        if (profile !== undefined)
            profileAdapters.get(profile)?.preferModel(event.data.provider, event.data.model);
        if (controlSubscribers.has(session.id))
            controlsChanged(session.id);
    });
    // A turn finishing or a browser leaving the conversation does not dispose
    // the host session. Its actual teardown releases ACP processes and jobs.
    const disposeSessionRuntimeCleanup = installAcpSessionRuntimeCleanup(ctx, async (session) => {
        const results = await Promise.allSettled([...profileAdapters.values()].map((adapter) => adapter.disposeSession(session)));
        const errors = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
        if (errors.length)
            throw new AggregateError(errors, 'Could not release ACP profiles');
    });
    const ownedSidecar = sidecar;
    const ownedSessionReadGate = async (sessionId) => {
        // The sidecar is the authority for both audit and Activity ownership;
        // SessionStore liveness is intentionally not accepted as a grant.
        return (await ownedSidecar?.hasDurableActivityOwner(sessionId)) ?? false;
    };
    const activityReadStatus = async (sessionId) => {
        let liveProvider;
        try {
            liveProvider = sessionStore?.get(sessionId)?.requestHeader()?.config.provider;
        }
        catch {
            liveProvider = undefined;
        }
        return activityReadStatusOf({
            sessionId,
            sidecar,
            liveProvider,
            ownsProvider,
        });
    };
    const canRegisterRemote = typeof ctx.reflect?.provide === 'function';
    let existingRemote;
    try {
        existingRemote = holder.get('dshAcp');
    }
    catch {
        existingRemote = undefined;
    }
    let nativeForkRegistrar;
    let initializeNativeForkScope;
    let handoffs;
    let profileInstances = new Map();
    if (options.installRemote === true && canRegisterRemote && sidecar !== undefined && existingRemote === undefined) {
        const handoffService = (handoffs = new AcpHandoffs(ctx, sidecar, (provider) => routeGenerations.get(provider)?.identity ?? null, () => config.handoffHistoryTool?.get() !== false));
        const pickerDefault = new HandoffPickerDefault(ctx, ownsProvider, canSwitchNamedModel, async (id, provider) => {
            const profile = acpAgentIdFromRoute(provider);
            if (!profile)
                return undefined;
            const adapter = profileAdapters.get(profile);
            const snapshot = await adapter?.agentSessionSnapshot(id);
            if (adapter !== profileAdapters.get(profile) || snapshot?.sessionId !== id || snapshot.profileId !== profile)
                return undefined;
            const model = snapshot.managedModel?.confirmed;
            return model ? acpDeclaredModelRoute(model) : undefined;
        });
        const registrar = (nativeForkRegistrar = createNativeForkRegistrar(ctx, sidecar, (id, owner, binding, point) => ownsProvider(binding.provider) &&
            profileAdapters.get(binding.profileId)?.liveReplyForkUnsupported(id, owner, binding, point) === true));
        let nativeForkScope;
        initializeNativeForkScope = () => {
            try {
                nativeForkScope = { ok: true, value: sidecar.initializeNativeForkScope() };
            }
            catch (error) {
                nativeForkScope = { ok: false, error };
            }
        };
        const registrySignal = ctx.fiber.signal;
        new AcpRemoteService(ctx, {
            ...(storage && { storage }),
            createdSessions: (source) => sidecar.independentSessions?.list(source, currentProfileIdentity) ?? [],
            selectBlankSessionModel: (id, target, authorize) => pickerDefault.selectBlank(id, target, authorize),
            restoreHandoffSource: (id, source, target, authorize) => pickerDefault.restore(id, source, target, authorize),
            handoff: async (sessionId, command, authorize, principal) => {
                try {
                    return await handoffService.action(sessionId, command, authorize, principal);
                }
                catch (error) {
                    if (error instanceof Error &&
                        ['ACP_SESSION_DELETED', 'ACP_SESSION_DESTINATION_DELETED'].includes(error.message))
                        throw changedSession();
                    throw error;
                }
            },
            retryModelSwitchInput: (id, seq, principal, authorized, callerSignal, canSelectModel, confirmation) => {
                const signal = AbortSignal.any([callerSignal, registrySignal]);
                return retryModelSwitchInput(ctx, sidecar, id, seq, principal, authorized, signal, async (profile, intent) => {
                    const adapter = profileAdapters.get(profile);
                    if (!adapter || !canSelectModel?.())
                        throw new Error('ACP model selection is unavailable.');
                    await adapter.setAgentSessionOption(id, { kind: 'config', id: intent.optionId, value: intent.target }, canSelectModel, signal, intent);
                }, canSwitchNamedModel, {
                    allowed: confirmation.allowed,
                    ...(confirmation.expected && { expected: confirmation.expected }),
                    ...(confirmation.only && {
                        verify: async (binding, owner, target, signal, current) => {
                            const adapter = profileAdapters.get(binding.profileId);
                            if (!adapter)
                                throw new Error('ACP model selection is unavailable.');
                            await adapter.confirmUnsentModel(id, owner, binding, target, signal, () => current() && profileAdapters.get(binding.profileId) === adapter);
                        },
                    }),
                });
            },
            nativeForkScope: () => {
                if (nativeForkScope === undefined)
                    throw new Error('ACP fork scope has not been initialized');
                if (!nativeForkScope.ok)
                    throw nativeForkScope.error;
                return nativeForkScope.value;
            },
            nativeForkUnsupported: registrar.unsupported,
            nativeFork: (sessionId, sourceSessionId, atSeq) => registrar.register({ dshSessionId: sessionId, sourceSessionId, atSeq }),
            registry: {
                nativeReviewCatalogs: () => nativeReviewCatalogs(ctx),
                // Remote health addresses a configured profile by its stable settings
                // id (`codex`), while the LLM registry addresses the execution route
                // as `acp-codex`. Keep those two namespaces separate; otherwise the
                // Settings panel's targeted check is always reported as unknown.
                agents: (active) => new Map(Object.entries(agents).filter(([id, p]) => !active || p === activeAgents[id])),
                registeredProviders: () => [...registrations.keys()].map(acpRouteId),
                reinstalledProviders: () => [...registrations.keys()].filter((id) => profileInstances.has(id)).map(acpRouteId),
                switchableProviders: () => [...registrations.keys()]
                    .filter((id) => profileAdapters.get(id)?.supportsNamedModelSwitch(acpRouteId(id)))
                    .map(acpRouteId),
                registeredProviderGenerations: () => Object.fromEntries([...routeGenerations].map(([route, { generation }]) => [route, generation])),
                // Health delegates to the exact adapter registered for the profile;
                // this keeps Settings and the stock ModelPicker on one cache/key and
                // one in-flight probe. There is deliberately no detached fallback.
                probeCacheFor: (id) => (agents[id] === activeAgents[id] ? profileAdapters.get(id) : undefined),
                modelsChanged: (profileIds) => {
                    for (const id of profileIds)
                        registrations.get(id)?.replace([acpRouteId(id)]);
                },
            },
            // Health's executable/version facts must use the same host subprocess
            // seam as the ACP probe.  Omitting this made a successful probe coexist
            // with executable=false/version=null in the Settings panel.
            subprocess,
            hostVersion: currentHostVersionMismatch,
            approvalChildren: createApprovalChildrenReader(ctx, ownsProvider, pendingChildApprovals),
            teamManagement: createTeamManagement(ctx, ownsProvider, async (id) => {
                if (!isSafeSessionId(id))
                    return undefined;
                const lookup = await sidecar.readLatestBinding(id);
                return lookup?.status === 'ok' ? lookup.binding.provider : undefined;
            }, { sidecar, adapterFor: (provider) => profileAdapters.get(provider.slice(4)) }),
            // Header/audit facts are read-only host facts.  Keeping them here makes
            // the additive provider composition useful to the stock header utility
            // without creating a second Agent lifecycle in the provider bridge.
            backendFacts: {
                readBindingOwner: (sessionId) => bindingOwnerOf(sessionId, profileInstances, sidecar, () => sessionStore?.get(sessionId)?.requestHeader()?.config.provider),
                readBindingProvider: async (sessionId) => {
                    if (!isSafeSessionId(sessionId))
                        return undefined;
                    const lookup = await sidecar.readLatestBinding(sessionId).catch(() => undefined);
                    return lookup?.status === 'ok' ? lookup.binding.provider : undefined;
                },
                peekHeaderProvider: async (sessionId) => {
                    const session = sessionStore?.get(sessionId);
                    if (session === undefined)
                        throw new Error('DSH session is not available');
                    return session.requestHeader()?.config.provider;
                },
                hasLiveAgent: (sessionId) => sessionStore?.get(sessionId) !== undefined,
            },
            bindingFacts: {
                countBoundSessions: async (provider) => {
                    const bindings = await sidecar.listBindings();
                    return bindings.filter((entry) => entry.binding.provider === provider).length;
                },
                listBoundProviders: () => sidecar.listBoundProviders(),
            },
            recentApprovalReviews: (sessionId, beforeSeq) => sidecar.readPermissionHistory(sessionId, projectApprovalReviewPage, beforeSeq),
            auditTimeline: {
                recentStart: (sessionId, head) => sidecar.supportSnapshotStart(sessionId, 'audit', head, ACP_SUPPORT_EXPORT_ROW_LIMIT),
                head: async (sessionId) => sidecar.auditHead(sessionId),
                scanPage: async (sessionId, afterSeq, limit, throughSeq, newestFirst) => {
                    const page = await sidecar.listPageScan(sessionId, afterSeq, limit, throughSeq, newestFirst);
                    return { ...page, entries: page.entries.map(auditTimelineRowOf) };
                },
            },
            activityTimeline: {
                scanPage: (sessionId, after, limit, head) => sidecar.activityPageScan(sessionId, after, limit, head),
                recentStart: (sessionId, head) => sidecar.supportSnapshotStart(sessionId, 'activity', head, ACP_SUPPORT_EXPORT_ROW_LIMIT),
                snapshotPage: (sessionId, throughRevision, afterActivityId, limit) => sidecar.activitySnapshotPage(sessionId, throughRevision, afterActivityId, limit),
                snapshot: (sessionId, limit, filter) => sidecar.activitySnapshot(sessionId, limit, filter),
                page: (sessionId, afterRevision, limit, filter, throughRevision) => sidecar.activityPage(sessionId, afterRevision, limit, filter, throughRevision),
                currentPage: (sessionId, afterActivitySeq, limit, filter, throughRevision, afterActivityId) => sidecar.activityCurrentPage(sessionId, afterActivitySeq, limit, filter, throughRevision, afterActivityId),
                head: (sessionId, filter) => sidecar.activityHead(sessionId, filter),
                subscribe: (sessionId, filter, subscriber) => sidecar.subscribeActivity(sessionId, filter ?? {}, subscriber),
            },
            ...(sessionDeletion && { sessionDeletion }),
            ownedSessionReadGate,
            activityReadStatus,
            activityAccess: ownedSessionReadGate,
            projectedSubagentIds: () => sidecar.listProjectedSubagentIds(),
            imageInputAvailable: attachments !== undefined,
            recoveryStateStore: {
                waitStage: (sessionId) => {
                    const owner = ctx.get('agents', false)?.get(sessionId);
                    const provider = owner?.session.requestHeader()?.config.provider;
                    const id = provider && acpAgentIdFromRoute(provider);
                    return id ? profileAdapters.get(id)?.diagnosticWaitStage(sessionId) : undefined;
                },
                read: async (sessionId) => {
                    const adapters = [...profileAdapters.values()];
                    const fallback = adapters
                        .map((adapter) => adapter.recoveryStateFallback(sessionId))
                        .find((candidate) => candidate !== undefined);
                    // An in-memory gate exists only when durable recovery persistence
                    // failed, so it must outrank any older healthy sidecar record.
                    // A live prompt holds the same send guard as a crashed one. Never
                    // turn active work or a pending local save into a recovery request.
                    const localStatus = adapters
                        .map((adapter) => adapter.localSettlementStatus(sessionId))
                        .find((candidate) => candidate !== undefined);
                    const idle = !localStatus && !adapters.some((adapter) => adapter.ownsActiveDispatch(sessionId));
                    let visibleState = fallback ?? (await sidecar.readRecoveryState(sessionId, idle ? 'idle' : undefined));
                    if (fallback === undefined && visibleState !== undefined) {
                        const profileId = visibleState.provider === undefined ? undefined : acpAgentIdFromRoute(visibleState.provider);
                        const adapter = profileId === undefined ? undefined : profileAdapters.get(profileId);
                        if (adapter?.isSavingDirectoryFork(sessionId, visibleState))
                            visibleState = undefined;
                        else if (visibleState.kind === 'reconnect-required' &&
                            (await adapter?.isAutomaticDirectoryHandoff(sessionId, visibleState)))
                            visibleState = { ...visibleState, kind: 'healthy' };
                    }
                    // A real recovery outcome (especially outcome-unknown) always wins.
                    // Settlement status is volatile display context and is never written
                    // to the recovery sidecar.
                    const view = recoveryViewWithLocalStatus(sessionId, visibleState, localStatus);
                    if (!view || view.kind === 'healthy' || !visibleState?.disconnectedDispatchKey)
                        return view;
                    try {
                        const dispatch = await sidecar.readDispatch(sessionId, visibleState.disconnectedDispatchKey);
                        const proof = dispatch?.provenance;
                        if (dispatch?.state === 'dispatch-uncertain' &&
                            dispatch.provider === view.provider &&
                            typeof proof?.anchorMessageId === 'string' &&
                            Array.isArray(proof.acceptedMessageIds) &&
                            proof.acceptedMessageIds.includes(proof.anchorMessageId))
                            return { ...view, interruptedMessageId: proof.acceptedMessageIds.includes(proof.steeringAnchor)
                                ? proof.steeringAnchor : proof.anchorMessageId };
                    }
                    catch {
                        // The recovery dock remains available when a damaged ledger cannot identify the interrupted message.
                    }
                    return view;
                },
            },
            recoveryAdapter: (provider) => {
                const id = acpAgentIdFromRoute(provider);
                return id === undefined ? undefined : profileAdapters.get(id);
            },
            agentSessionChanges: {
                canRead: async (sessionId) => sessionStore?.get(sessionId) !== undefined || (await ownedSessionReadGate(sessionId)),
                subscribe: (sessionId, changed) => {
                    const subscribers = controlSubscribers.get(sessionId) ?? new Set();
                    controlSubscribers.set(sessionId, subscribers);
                    subscribers.add(changed);
                    return () => {
                        subscribers.delete(changed);
                        if (subscribers.size === 0)
                            controlSubscribers.delete(sessionId);
                    };
                },
            },
            agentSessionControl: (provider) => {
                const id = acpAgentIdFromRoute(provider);
                return id === undefined ? undefined : profileAdapters.get(id);
            },
        });
    }
    // Each registered profile adapter owns both its model-catalog probe and the
    // Settings health view of that probe. There is no detached fallback cache.
    const ready = Promise.withResolvers();
    // A create/resume may already be waiting when the plugin is unloaded.  Do
    // not leave that caller suspended forever: resolving the barrier lets the
    // authoritative route lookup fail closed below.  `resolve` is idempotent,
    // so normal initialization and disposal may safely race.
    ctx.effect(() => () => ready.resolve(), '@zaimokuza/dsh-acp-adapter: release ACP route readiness waiters');
    // Facts are constructed by the sorted builder above, so their JSON is
    // canonical; a string compare replaces a deep-equal helper.
    let registeredKey = '';
    const ensureRegistration = () => {
        const availableAgents = Object.fromEntries(Object.entries(agents).filter(([id, config]) => retiredAgentReason(id, config) === undefined));
        const facts = acpRegistrationFacts(availableAgents);
        // Registration facts include the selector label, while the shared launch
        // identity additionally fences the model catalogue from command/args/env/
        // runtime edits. Values are hashed and never enter the registration key.
        const identities = Object.entries(availableAgents)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([id, config]) => [id, profileLaunchIdentityHash(id, config, process.env, localExecution)]);
        const key = JSON.stringify({ facts, identities });
        // DSH caches the resolved defaults in its model picker. Notify just the affected
        // routes for preference edits, keeping both launch and session identities stable.
        const refresh = Object.keys(availableAgents).filter((id) => key !== registeredKey || !sameReasoningDefaults(activeAgents[id], availableAgents[id]));
        if (key === registeredKey && !refresh.length) {
            activeAgents = { ...availableAgents };
            return;
        }
        const previousActive = activeAgents;
        const created = [];
        const touched = [];
        // Existing adapters resolve their config through this detached candidate
        // during replace/register; restore it if any registration fails.
        activeAgents = { ...availableAgents };
        try {
            for (const id of refresh) {
                const config = availableAgents[id];
                if (config === undefined)
                    continue;
                let routeAdapter = profileAdapters.get(id);
                if (routeAdapter === undefined) {
                    const sessionCwd = (sessionId) => {
                        const session = sessionStore?.get(sessionId);
                        return session && ctx.get('workingDirectory', false)?.get(session);
                    };
                    const projectTools = (sessionId) => openCodeProjectToolSelection(id, activeAgents[id], subprocess, sessionCwd(sessionId));
                    const nativeFiles = (sessionId) => {
                        const profile = activeAgents[id];
                        if (!profile?.nativeFileTools?.length || !profile.nativeFileWorkspaces?.length)
                            return undefined;
                        return localProfileFileTools(id, profile, subprocess, sessionCwd(sessionId));
                    };
                    routeAdapter = new AcpProfileAdapter(id, () => activeAgents[id], subprocess, (sessionId) => acpSessionView(ctx, sessionStore?.get(sessionId), readFacts), ledgerStore, undefined, undefined, sidecar, attachments, resolveNativeQuestions, sidecar === undefined
                        ? undefined
                        : async (operation) => {
                            const projector = externalSubagentProjector;
                            if (projector === undefined)
                                throw new Error('ACP_SUBAGENT_PERSISTENCE_UNAVAILABLE');
                            await projector.withProjection(async (project) => {
                                await operation(async (observation, context) => {
                                    const store = sessionStore;
                                    if (store === undefined)
                                        throw new Error('ACP_SUBAGENT_PARENT_UNAVAILABLE');
                                    const parent = store.get(context.parentDshSessionId);
                                    if (!parent && observation.depth > 1 && context.parentDshSessionId === observation.parentProjection?.()) {
                                        // A committed one-shot need not be loaded into the live store.
                                        // Check its durable identity and depth, never synthesize a parent.
                                        const result = await project(observation, {
                                            ...context,
                                            flushParent: async () => {
                                                const header = (await projector.persistence.stat(context.parentDshSessionId))?.header;
                                                return header?.origin === 'subagent' && header.id === context.parentDshSessionId &&
                                                    header.cwd === context.parentCwd && header.delegationDepth === context.parentDelegationDepth;
                                            },
                                        });
                                        return result?.childSessionId;
                                    }
                                    if (parent === undefined)
                                        throw new Error('ACP_SUBAGENT_PARENT_UNAVAILABLE');
                                    const result = await project(observation, {
                                        ...context,
                                        flushParent: async () => await flushClosedParent(store, context.parentDshSessionId, parent, () => readFacts(parent).turnOpen),
                                    });
                                    return result?.childSessionId;
                                });
                            });
                        }, (message, fields) => log.warn(message, fields ?? { operation: 'claude-draft-subagent-capability' }), (sessionId) => resolveTerminalJobs(ctx, sessionId), (sessionId, capabilities, wireProfile, schemas) => createDshToolBridge(ctx, sessionId, capabilities, wireProfile, schemas, readToolAdmission, reviewIntents, () => nativeFiles(sessionId), () => projectTools(sessionId)), (sessionId, schemas) => toolBridgeKey(ctx, sessionId, schemas, () => nativeFiles(sessionId), () => projectTools(sessionId)), controlsChanged, ctx[Context.root], continuity, namedSteps, reviewIntents);
                    profileAdapters.set(id, routeAdapter);
                    if (localExecution && config.args?.[1] === 'claude-agent-acp') {
                        routeAdapter.satSettings = new ClaudeSettings(routeAdapter,
                            route => ctx.emit('llm/models-updated', route),
                            message => ctx.logger.warn(message));
                        routeAdapter.satSettings.start();
                    }
                    created.push(id);
                }
                const route = acpRouteId(id);
                const handle = registrations.get(id);
                if (handle === undefined) {
                    registrations.set(id, ctx.llm.registerAdapter([route], routeAdapter));
                }
                else {
                    touched.push(id);
                    handle.replace([route]);
                }
            }
        }
        catch (error) {
            for (const id of created) {
                try {
                    registrations.get(id)?.();
                }
                catch {
                    /* best effort rollback */
                }
                registrations.delete(id);
                const adapter = profileAdapters.get(id);
                if (adapter !== undefined)
                    void closeProfile(adapter).catch(() => undefined);
                profileAdapters.delete(id);
            }
            activeAgents = previousActive;
            // A replace may have synchronously refreshed host metadata before a
            // later profile collided. Re-emit the old snapshot for those routes.
            for (const id of touched) {
                try {
                    registrations.get(id)?.replace([acpRouteId(id)]);
                }
                catch {
                    /* best effort */
                }
            }
            throw error;
        }
        for (const [id, handle] of registrations) {
            if (availableAgents[id] !== undefined)
                continue;
            handle();
            registrations.delete(id);
            const adapter = profileAdapters.get(id);
            if (adapter !== undefined)
                void closeProfile(adapter).catch(() => undefined);
            profileAdapters.delete(id);
        }
        // Advance only after the whole registration succeeds. A rename or catalog
        // refresh keeps its generation; reinstating even the same command gets a new one.
        routeGenerations = new Map(identities.map(([id, identity]) => {
            const route = acpRouteId(id);
            const previous = routeGenerations.get(route);
            return [
                route,
                previous?.identity === identity ? previous : { identity, generation: globalThis.crypto.randomUUID() },
            ];
        }));
        registeredKey = key;
        for (const sessionId of controlSubscribers.keys())
            controlsChanged(sessionId);
    };
    installExternalAgentContext(ctx, (provider) => provider !== undefined && ownsProvider(provider));
    const onSettingsChange = () => {
        // llm-pi-ai precedent: a refused swap (route owned by another adapter
        // family) keeps the previous routes serving and advances no facts, so
        // returning to a working configuration re-applies.
        try {
            ensureRegistration();
        }
        catch (error) {
            log.error('dsh-acp: keeping the previously registered routes after a refused update', {
                operation: 'registry-sync',
                result: 'error',
            });
            log.error(error);
        }
    };
    // Capture the exact disposers: Cordis otherwise starts sibling cleanup concurrently.
    // Accepted projection/repair and final Activity writes retain their registry,
    // catalog, persistence scope and Sidecar until their final dependency use.
    const disposeResources = ctx.effect(function* () {
        const resources = [];
        const own = (dispose) => {
            resources.push(dispose);
            return dispose;
        };
        yield own(executionFacts.dispose);
        yield own(ctx.effect(() => () => sidecar?.dispose()));
        if (historyRepair)
            yield own(historyRepair.dispose);
        if (persistenceFiber !== undefined)
            yield own(persistenceFiber.dispose);
        if (nativeForkRegistrar !== undefined)
            yield own(nativeForkRegistrar.releaseQuery);
        yield own(disposeSessionRuntimeCleanup);
        yield own(ctx.effect(() => async () => {
            disposed = true;
            stopObservingReviewer?.();
            await handoffs?.close();
            await stopCreates?.();
            await nativeForkRegistrar?.drain();
            externalSubagentProjector = undefined;
            const projections = [...projectionOwners].map((projector) => projector.close());
            for (const handle of registrations.values()) {
                try {
                    handle();
                }
                catch (error) {
                    log.warn(`dsh-acp: route disposal failed: ${String(error)}`);
                }
            }
            registrations.clear();
            routeGenerations.clear();
            const results = await Promise.allSettled([...profileAdapters.values()].map(closeProfile));
            for (const result of results) {
                if (result.status === 'rejected')
                    log.warn(`dsh-acp: profile runtime disposal failed: ${String(result.reason)}`);
            }
            profileAdapters.clear();
            while (retiringProfiles.size > 0)
                await Promise.allSettled([...retiringProfiles]);
            await Promise.allSettled(projections);
        }));
        // Cordis serial effects skip later disposers on rejection. Attempt every
        // owned cleanup in order before reporting a failure, including final storage release.
        yield ctx.effect(() => async () => {
            const failures = [];
            for (const dispose of resources.reverse()) {
                try {
                    await dispose();
                }
                catch (error) {
                    failures.push(error);
                }
            }
            if (failures.length > 0)
                throw new AggregateError(failures, 'ACP registry cleanup failed');
        });
    }, '@zaimokuza/dsh-acp-adapter: drain profile routes and projections before dependencies');
    const continuityLease = continuity.borrow(disposeResources);
    ctx.effect(function* () {
        yield disposeResources;
        yield ctx.effect(() => () => continuityLease.close());
    }, '@zaimokuza/dsh-acp-adapter: retain registry cleanup until Host shutdown');
    // Initialize scope metadata only after its exact disposal chain is owned.
    // This setup is synchronous; Remote reads never create or replace the scope.
    initializeNativeForkScope?.();
    let registeredProfileIds;
    const refreshConfig = () => {
        if (disposed)
            return;
        const snapshot = structuredClone(config.agents.get());
        const ids = Object.keys(snapshot).sort();
        const profileList = JSON.stringify(ids);
        if (profileList !== registeredProfileIds) {
            profileInstances = sidecar?.syncProfileInstances(ids) ?? new Map();
            registeredProfileIds = profileList;
        }
        for (const [id, instance] of profileInstances) {
            if (snapshot[id])
                Object.assign(snapshot[id], { [ACP_PROFILE_INSTANCE]: instance });
        }
        for (const id of ids)
            if (JSON.stringify(agents[id]) === JSON.stringify(snapshot[id]))
                snapshot[id] = agents[id];
        agents = snapshot;
        onSettingsChange();
        const reviewEnabled = config.aiApproval.get();
        // A running review without an explicit high-risk preference predates automatic denials.
        const highRiskAction = config.highRiskAction?.get() ?? 'ask';
        reviewIntents.setEnabled(reviewEnabled);
        const devinModel = config.devinReviewModel.get();
        const selection = config.reviewSelection?.get();
        let destination;
        if (selection) {
            const { profileId, model, identity } = selection;
            const config = activeAgents[profileId];
            const profile = config &&
                agents[profileId] &&
                reviewIdentity(profileId, config) === identity &&
                reviewIdentity(profileId, agents[profileId]) === identity
                ? config
                : undefined;
            const reviewer = profile && cliReviewer(profileId, profile);
            destination = {
                native: bindNativeReview(ctx, selection),
                ...(selection.includeClaude && { includeClaude: true }),
                profileId,
                model,
                identity,
                profile,
                checkedModels: () => reviewer && profile
                    ? checkedReviewModels(reviewer, profile, profileAdapters.get(profileId)?.probeSnapshot(acpRouteId(profileId)))
                    : undefined,
            };
        }
        const selectedAdapter = reviewEnabled && destination?.profile ? profileAdapters.get(destination.profileId) : undefined;
        if (selectedAdapter !== observedReviewer) {
            stopObservingReviewer?.();
            observedReviewer = selectedAdapter;
            stopObservingReviewer = selectedAdapter?.subscribeDiscoveryChanges(() => {
                for (const sessionId of controlSubscribers.keys())
                    controlsChanged(sessionId);
            });
        }
        let reviewChanged = false;
        for (const adapter of profileAdapters.values())
            if (adapter.configureApprovalReview(reviewEnabled, devinModel, destination, highRiskAction))
                reviewChanged = true;
        if (reviewChanged)
            for (const sessionId of controlSubscribers.keys())
                controlsChanged(sessionId);
    };
    refreshConfig();
    ready.resolve();
    if (sidecar !== undefined)
        installInheritedModelSelection(ctx, (provider) => {
            const id = acpAgentIdFromRoute(provider);
            return id === undefined ? undefined : profileAdapters.get(id);
        });
    ctx.on('loader/volatile-update', refreshConfig);
    return {
        ready: ready.promise,
        agents: () => new Map(Object.entries(agents)),
        resolveRoute(provider) {
            const id = acpAgentIdFromRoute(provider);
            if (id === undefined)
                return undefined;
            const config = activeAgents[id];
            if (config === undefined)
                return undefined;
            // 运行时身份由消费方经 effectiveRuntimeOf(id, config) 解析
            // （runtime 字段优先、id 回退），不随解析结果复制一份
            return { id, config };
        },
    };
}
//# sourceMappingURL=installed-profile-registry.js.map