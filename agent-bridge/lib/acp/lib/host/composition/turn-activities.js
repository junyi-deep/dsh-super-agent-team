import { identifiedPlanActivity } from "./identified-plans.js";
import { codexGuardianDenial } from "../../agents/codex.js";
import { codeBuddyBashFailed, isCodeBuddyConnection } from "../../agents/codebuddy.js";
import { EXTERNAL_DELEGATION_PENDING_LIMIT, ExternalDelegationNormalizer, } from "../../domain/subagent/external-delegation.js";
import { ACP_ACTIVITY_RAW_MAX } from "../../persistence/sidecar.js";
import { hostProgramCalls } from "../tools/program-call-receipts.js";
import { hostFileDiff } from "../tools/file-diff-receipts.js";
import { activityHostToolControlOutcome } from "../../contract/tool-control-outcome.js";
import { acpModelConfigOption } from "../../contract/model-selection.js";
import { AcpToolCallReducer } from "./tool-call-reducer.js";
import { activitiesForNotification, activityStatus, withExternalDelegations, isTerminalActivityStatus, } from "./notification-activities.js";
/** Reduce sparse ACP notifications into DSH rows in the same order as the streamed answer. */
export function turnActivities(host) {
    const { sessionId, profile, profileKind, runtime, storage, terminalOutcomes, managedTurn, session, reply, scheduleContent, emitAgentContent, } = host;
    let activityFallbackSeq = 0;
    let activityWriteTail = Promise.resolve();
    const currentActivities = new Map();
    const visiblePlanAnchors = new Map();
    const externalDelegations = [];
    const delegationNormalizer = new ExternalDelegationNormalizer(profileKind);
    const externalFactsByTool = new Map();
    const toolActivityBases = new Map();
    let externalFactCount = 0;
    const rememberExternalFact = (fact) => {
        const toolCallId = fact.sourceToolCallId;
        if (toolCallId === undefined)
            return;
        let facts = externalFactsByTool.get(toolCallId);
        if (facts === undefined) {
            if (externalFactCount >= EXTERNAL_DELEGATION_PENDING_LIMIT)
                return;
            facts = new Map();
            externalFactsByTool.set(toolCallId, facts);
        }
        if (!facts.has(fact.vendorDelegationKey)) {
            if (externalFactCount >= EXTERNAL_DELEGATION_PENDING_LIMIT)
                return;
            externalFactCount += 1;
        }
        facts.set(fact.vendorDelegationKey, fact);
    };
    const factsForTool = (toolCallId) => [
        ...(externalFactsByTool.get(toolCallId)?.values() ?? []),
    ];
    const factFromObservation = (observation, observedAt) => {
        if (observation.sourceToolCallId === undefined)
            return undefined;
        return {
            profileKind: observation.profileKind,
            vendorDelegationKey: observation.vendorDelegationKey,
            ...(observation.vendorChildId === undefined ? {} : { vendorChildId: observation.vendorChildId }),
            sourceToolCallId: observation.sourceToolCallId,
            label: observation.label,
            status: observation.status,
            observedStartedAt: observation.timing.observedStartedAt,
            observedAt,
        };
    };
    const toolChildren = new Map();
    // Tool ids are session-scoped, while sparse patch state belongs to this
    // one prompt projection.  Never carry a partially observed call into a
    // later DSH turn, even if an Agent reuses its id.
    const toolCallReducer = new AcpToolCallReducer();
    const activityPositions = new Map();
    const activityOwners = new Map();
    const withTerminalOutcome = (activity) => {
        if (activity.kind !== 'tool' || activity.rawDetail === undefined || terminalOutcomes === undefined)
            return activity;
        try {
            const detail = JSON.parse(activity.rawDetail);
            const outcome = terminalOutcomes.resolve(runtime.acpSessionId, detail.content);
            if (outcome === undefined)
                return activity;
            const rawDetail = JSON.stringify({ ...detail, hostTerminalOutcome: outcome });
            return rawDetail === activity.rawDetail || rawDetail.length > ACP_ACTIVITY_RAW_MAX
                ? activity
                : { ...activity, rawDetail };
        }
        catch {
            return activity;
        }
    };
    const scheduleActivity = (activity) => {
        if (typeof storage.upsertActivity !== 'function')
            return;
        activity = withTerminalOutcome(activity);
        currentActivities.set(activity.activityId, activity);
        let activityOwner = activityOwners.get(activity.activityId);
        if (activityOwner === undefined) {
            activityOwner = host.owner();
            activityOwners.set(activity.activityId, activityOwner);
        }
        const fallbackAnchor = activityOwner.anchor;
        const stableActivityId = `${fallbackAnchor}:${activity.activityId}`;
        const rawPosition = activityPositions.get(activity.activityId);
        const position = rawPosition === undefined ? undefined : Math.max(0, rawPosition - activityOwner.offset);
        activityWriteTail = activityWriteTail.then(async () => {
            try {
                await storage.upsertActivity({
                    ...(position === undefined ? {} : { contentIndex: position }),
                    dshSessionId: sessionId,
                    ownerDshSessionId: sessionId,
                    promptAnchorMessageId: fallbackAnchor,
                    // Tool ids are only unique within an ACP turn. Prefixing with
                    // the DSH turn anchor prevents a later turn from replacing an
                    // earlier row while preserving the vendor id in the suffix.
                    activityId: stableActivityId,
                    time: Date.now(),
                    kind: activity.kind,
                    ...(activity.display === undefined ? {} : { display: activity.display }),
                    status: activity.status,
                    presentation: activity.presentation,
                    ...(activity.rawDetail === undefined ? {} : { rawDetail: activity.rawDetail }),
                });
            }
            catch {
                // Activity detail is a presentation aid. A malformed/overlarge
                // detail must not block the ACP turn; binding and dispatch WAL
                // failures remain fail-closed above.
            }
        });
        activityFallbackSeq += 1;
    };
    // Terminal exits may precede the tool's terminal reference or arrive
    // after it. Subscribe only while this exact prompt owns its projection.
    const stopWatchingTerminalOutcomes = terminalOutcomes?.subscribe(() => {
        for (const activity of currentActivities.values()) {
            const enriched = withTerminalOutcome(activity);
            if (enriched !== activity)
                scheduleActivity(enriched);
        }
    });
    const settleRunningActivities = () => {
        // A prompt terminal (including cancellation) does not establish that
        // an Agent-owned tool stopped. Preserve reported tool terminals and
        // leave missing results explicit instead of inferring execution exit.
        for (const activity of currentActivities.values()) {
            if (activity.kind !== 'plan' && !isTerminalActivityStatus(activity.status))
                scheduleActivity({ ...activity, status: 'unfinished' });
        }
    };
    const toolStartObservations = new Map();
    const limitGroups = new Map();
    const reviewDenial = (anchor, call) => {
        const threadId = runtime.acpSessionId;
        if (!call ||
            !threadId ||
            profileKind !== 'codex' ||
            runtime.agentInfo?.name !== '@agentclientprotocol/codex-acp' ||
            toolStartObservations.get(call.callId)?.anchor !== anchor)
            return;
        return codexGuardianDenial(threadId, call);
    };
    const toolContentBoundaries = new Map();
    const onUpdate = (notification) => {
        const update = notification.update;
        if (runtime.options?.bridgeChildren && (notification.sessionId !== runtime.acpSessionId ||
            ['subagent_update','session_message','session_message_chunk'].includes(update.sessionUpdate))) return;
        if (runtime.acpSessionId !== undefined && notification.sessionId !== runtime.acpSessionId) {
            // Child output belongs to a previously announced native child. Its
            // session-scoped tool ids, usage and settings never update the parent.
            if (profileKind === 'claude' && update.sessionUpdate === 'agent_message_chunk')
                delegationNormalizer.acceptNotification(notification, Date.now());
            return;
        }
        if (update.sessionUpdate === 'usage_update' || update.sessionUpdate === 'config_option_update')
            managedTurn?.observe(notification, acpModelConfigOption(runtime.configOptions)?.currentValue);
        const observedAt = Date.now();
        const delegation = runtime.options?.bridgeChildren ? undefined : delegationNormalizer.acceptNotification(notification, observedAt);
        if (delegation !== undefined)
            externalDelegations.push(delegation);
        const completedFact = delegation === undefined ? undefined : factFromObservation(delegation, observedAt);
        if (update.sessionUpdate === 'plan_update' || update.sessionUpdate === 'plan_removed') {
            scheduleContent(() => {
                const { anchor, offset } = host.owner();
                const row = identifiedPlanActivity(host.profileId, sessionId, notification, anchor);
                if (!row)
                    return;
                const contentIndex = Math.max(0, reply.position - offset);
                activityWriteTail = activityWriteTail
                    .then(async () => {
                    // Each frame replaces the whole plan. A failed, empty or removed replacement cannot
                    // certify the previous contents as this prompt's answer.
                    visiblePlanAnchors.delete(row.activityId);
                    const saved = await storage.applyPlanActivity({ ...row, contentIndex });
                    if (!saved)
                        return;
                    if (saved.inserted)
                        reply.breakContent();
                    const { display, promptAnchorMessageId } = saved.activity;
                    if (notification.sessionId === runtime.acpSessionId &&
                        promptAnchorMessageId === anchor &&
                        (display?.planMarkdown?.trim() || display?.plan?.some((item) => item.content.trim())))
                        visiblePlanAnchors.set(row.activityId, anchor);
                    session?.publishPlan?.(saved.activity.display?.plan?.map(({ content, status }) => ({ content, status })) ?? [], {
                        activityId: saved.activity.activityId,
                        label: saved.activity.presentation,
                    });
                })
                    .catch(() => {
                    /* Presentation writes must not interrupt the Agent's turn. */
                });
                return activityWriteTail;
            });
            return;
        }
        const responseObservation = host.observe();
        if (completedFact !== undefined)
            rememberExternalFact(completedFact);
        const isToolUpdate = update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update';
        const toolId = isToolUpdate && typeof update.toolCallId === 'string'
            ? update.toolCallId
            : `fallback:${String(activityFallbackSeq + 1)}`;
        let toolCall;
        if (isToolUpdate) {
            const program = update[hostProgramCalls];
            const file = update[hostFileDiff];
            const patch = {
                callId: toolId,
                ...(update.title === undefined ? {} : { title: update.title }),
                ...(update.name === undefined ? {} : { name: update.name }),
                ...(update.kind === undefined ? {} : { kind: update.kind }),
                ...(update.status === undefined
                    ? {}
                    : {
                        status: isCodeBuddyConnection(profile, runtime.agentInfo?.name) && codeBuddyBashFailed(update)
                            ? 'failed'
                            : update.status,
                    }),
                ...(update.rawInput === undefined ? {} : { rawInput: update.rawInput }),
                ...(update.rawOutput === undefined ? {} : { rawOutput: update.rawOutput }),
                ...(program !== undefined || update.rawOutput !== undefined ? { hostProgramCalls: program ?? null } : {}),
                ...(file !== undefined || update.rawOutput !== undefined ? { hostFileDiff: file ?? null } : {}),
                ...(update.locations === undefined ? {} : { locations: update.locations }),
                ...(update.content === undefined ? {} : { content: update.content }),
            };
            toolCall = toolCallReducer.apply(patch, { externalSignalAborted: host.signal?.aborted === true });
            const terminal = isTerminalActivityStatus(activityStatus(toolCall.status));
            const previousTerminal = toolContentBoundaries.get(toolId);
            if (previousTerminal === undefined || (previousTerminal && !terminal)) {
                // A first-seen terminal patch may be late; only an observed
                // active lifecycle proves where the operation began.
                if (!terminal)
                    toolStartObservations.set(toolId, {
                        anchor: activityOwners.get(`tool:${toolId}`)?.anchor ?? responseObservation.anchor,
                        seq: responseObservation.seq,
                    });
                // A tool's first observation (or a new active lifecycle after a
                // terminal one) marks its insertion point in the answer stream.
                // A late terminal notification only updates activity state; it
                // must not split answer text that arrived after the tool began.
                scheduleContent(() => reply.breakContent());
            }
            toolContentBoundaries.set(toolId, terminal);
        }
        if (toolCall !== undefined) {
            const terminal = activityStatus(toolCall.status);
            if (terminal === 'completed' || terminal === 'failed' || terminal === 'cancelled') {
                for (const fact of delegationNormalizer.resolveToolCall(toolId, terminal, observedAt))
                    rememberExternalFact(fact);
            }
            else {
                for (const fact of delegationNormalizer.liveForToolCall(toolId))
                    rememberExternalFact(fact);
            }
        }
        if (toolCall === undefined && completedFact?.sourceToolCallId !== undefined) {
            const sourceToolCallId = completedFact.sourceToolCallId;
            scheduleContent(() => {
                const base = toolActivityBases.get(sourceToolCallId);
                const current = base === undefined ? undefined : currentActivities.get(base.activityId);
                if (base === undefined || current === undefined)
                    return;
                scheduleActivity(withExternalDelegations({ ...base, status: current.status }, factsForTool(sourceToolCallId)));
            });
        }
        const externalFacts = toolCall === undefined ? [] : factsForTool(toolId);
        const claudeMeta = notification.update._meta?.claudeCode;
        const claudeTool = profileKind === 'claude' &&
            runtime.agentInfo?.name === '@agentclientprotocol/claude-agent-acp' &&
            typeof claudeMeta === 'object' &&
            claudeMeta !== null &&
            'toolName' in claudeMeta
            ? claudeMeta.toolName
            : undefined;
        const toolSource = (claudeTool === 'Bash' || claudeTool === 'Edit' || claudeTool === 'Write') &&
            toolCall?.kind === (claudeTool === 'Bash' ? 'execute' : 'edit') &&
            (toolCall?.name == null || toolCall.name === claudeTool)
            ? `claude:${claudeTool}`
            : undefined;
        const normalized = activitiesForNotification(notification, `${String(notification.sessionId)}:${String(activityFallbackSeq + 1)}`, toolCall, externalFacts, toolSource, isToolUpdate ? runtime.toolControlOutcome?.(toolId) : undefined);
        if (toolCall !== undefined) {
            // Child ids include the content slot and kind. Replacing its kind or
            // removing a slot settles the old row before the new rows are written.
            const nextChildren = new Map(normalized.filter((row) => row.kind !== 'tool').map((row) => [row.activityId, row]));
            const status = activityStatus(toolCall.status);
            for (const previous of toolChildren.get(toolId)?.values() ?? []) {
                if (!nextChildren.has(previous.activityId) && !isTerminalActivityStatus(previous.status)) {
                    scheduleContent(() => scheduleActivity({ ...previous, status: isTerminalActivityStatus(status) ? status : 'completed' }));
                }
            }
            toolChildren.set(toolId, nextChildren);
        }
        scheduleContent(() => {
            const plan = normalized.find((activity) => activity.kind === 'plan')?.display?.plan;
            if (plan !== undefined)
                session?.publishPlan?.(plan);
            for (let activity of normalized) {
                if (activity.kind === 'tool' && toolCall !== undefined) {
                    // Use only the authenticated peer's paired review records. A live hint
                    // cannot settle a turn, send a second prompt or grant any permission.
                    const failure = activity.status === 'failed' && reviewDenial(responseObservation.anchor, toolCall);
                    if (failure && failure.limit) {
                        const group = limitGroups.get(failure.turnId) ?? limitGroups.size + 1;
                        limitGroups.set(failure.turnId, group);
                        activity = {
                            ...activity,
                            display: { ...activity.display, codexReviewLimit: { group, retryAt: failure.retryAt } },
                        };
                    }
                    toolActivityBases.set(toolId, activity);
                }
                const parentOwner = isToolUpdate ? activityOwners.get(`tool:${toolId}`) : undefined;
                if (!activityOwners.has(activity.activityId) && parentOwner !== undefined)
                    activityOwners.set(activity.activityId, parentOwner);
                if (!activityPositions.has(activity.activityId)) {
                    // A tool's detail rows are nested under its original call;
                    // late output must not split an unrelated streaming sentence.
                    const parentPosition = isToolUpdate ? activityPositions.get(`tool:${toolId}`) : undefined;
                    if (parentPosition === undefined)
                        reply.breakContent();
                    activityPositions.set(activity.activityId, parentPosition ?? reply.position);
                }
                scheduleActivity(activity);
            }
        });
        if (update.sessionUpdate === 'agent_message_chunk') {
            scheduleContent(async () => {
                await emitAgentContent(update.content, responseObservation, update.messageId);
            });
        }
        else if (update.sessionUpdate === 'agent_thought_chunk') {
            const thought = update.content;
            scheduleContent(() => reply.thought(thought, update.messageId));
        }
    };
    const finishExternalDelegations = () => {
        if (runtime.options?.bridgeChildren && !externalDelegations.length)
            externalDelegations.push(...runtime.options.bridgeChildren.projections(true));
        for (const fact of delegationNormalizer.finishPrompt(Date.now())) {
            rememberExternalFact(fact);
            const toolCallId = fact.sourceToolCallId;
            const base = toolCallId === undefined ? undefined : toolActivityBases.get(toolCallId);
            const current = base === undefined ? undefined : currentActivities.get(base.activityId);
            if (toolCallId === undefined || base === undefined || current === undefined)
                continue;
            scheduleActivity(withExternalDelegations({ ...base, status: current.status }, factsForTool(toolCallId)));
        }
    };
    const reviewReply = ({ requestId, toolCallId, judgment, scope, reply: decision, operation, detail, reason, alternative, }) => {
        scheduleContent(() => {
            const activityId = `review-decision:${requestId}`;
            const owner = activityOwners.get(`tool:${toolCallId}`);
            if (owner && !activityOwners.has(activityId))
                activityOwners.set(activityId, owner);
            if (!activityPositions.has(activityId))
                activityPositions.set(activityId, activityPositions.get(`tool:${toolCallId}`) ?? reply.position);
            scheduleActivity({
                activityId,
                kind: 'review-decision',
                status: decision === 'withdrawn' ? 'cancelled' : 'completed',
                presentation: decision,
                rawDetail: JSON.stringify({ judgment, scope, operation, detail, reason, alternative }),
            });
        });
    };
    function failedTools() {
        return [...currentActivities.values()].filter((activity) => {
            if (activity.kind !== 'tool' || activity.status !== 'failed')
                return false;
            const anchor = activityOwners.get(activity.activityId)?.anchor;
            if (anchor === undefined || activity.rawDetail === undefined)
                return true;
            try {
                // A Host-proven deferred wait is a control reply, not a tool failure.
                return (activityHostToolControlOutcome(JSON.parse(activity.rawDetail), {
                    ownerDshSessionId: sessionId,
                    promptAnchorMessageId: anchor,
                    activityId: `${anchor}:${activity.activityId}`,
                    status: activity.status,
                }) === undefined);
            }
            catch {
                return true;
            }
        });
    }
    return {
        onUpdate,
        reviewReply,
        failedTools,
        approvalFailure(anchor, failures) {
            // The activity map already coalesces duplicate patches by call ID.
            const deniedTurns = new Map();
            for (const { activityId } of failures ?? failedTools()) {
                if (!activityId.startsWith('tool:') || activityOwners.get(activityId)?.anchor !== anchor)
                    continue;
                const id = activityId.slice('tool:'.length);
                const denial = reviewDenial(anchor, toolCallReducer.get(id));
                if (!denial)
                    continue;
                const previous = deniedTurns.get(denial.turnId);
                deniedTurns.set(denial.turnId, {
                    count: (previous?.count ?? 0) + 1,
                    limit: denial.limit && (previous?.limit ?? true),
                    retryAt: !previous || previous.retryAt === denial.retryAt ? denial.retryAt : undefined,
                });
            }
            // Only attribute a cause when independent reviews in one turn agree.
            for (const turn of deniedTurns.values()) {
                if (turn.count < 2)
                    continue;
                if (deniedTurns.size === 1 && turn.limit)
                    return { kind: 'usageLimit', retryAt: turn.retryAt };
                return { kind: 'denied' };
            }
        },
        scheduleActivity,
        stopWatchingTerminalOutcomes,
        finishExternalDelegations,
        settleRunningActivities,
        externalDelegations,
        hasVisiblePlan: (anchor) => [...visiblePlanAnchors.values()].includes(anchor),
        ownerOf: (id) => activityOwners.get(id)?.anchor,
        toolStart: (id) => toolStartObservations.get(id),
        written: () => activityWriteTail,
    };
}
//# sourceMappingURL=turn-activities.js.map