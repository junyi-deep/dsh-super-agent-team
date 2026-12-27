import { z } from 'zod';
import { SUBAGENT_DESCRIPTOR_VERSION } from '@deepseek-ai/dsh-subagent';
import { acpReplayPayloadOf, acpReplayPayloadSchema } from "./acp-replay-payload.js";
import { EXTERNAL_SUBAGENT_DESCRIPTOR_PROVIDER } from "../../contract/external-subagent.js";
import { firstTurnOptionsForModel, firstTurnOptionsRecord, firstTurnOptionsSchema } from "./first-turn-options.js";
import { delegationInteractionRecord, delegationInteractions } from "../../contract/delegation.js";
import { unsentModelSwitchRecord, unsentModelSwitchSchema } from "./unsent-model-switch.js";
const stepSchema = z.object({
    turn: z.number(),
    step: z.number(),
    startSeq: z.number(),
    messageIds: z.array(z.string()),
    directInput: z.object({ id: z.string(), seq: z.number() }).nullable().optional(),
});
/** ACP-only execution facts; the host owns folding, persistence and invalidation. */
export const sessionFactsSchema = z.object({
    turnOpen: z.boolean(),
    turnSeen: z.boolean(),
    hasSemanticHistory: z.boolean(),
    priorSemanticHistory: z.boolean(),
    /** A completed local turn carried history before any model request was recorded. */
    completedWithoutModel: z.boolean(),
    openSteps: z.array(stepSchema),
    inheritedRemaining: z.number().int().nonnegative(),
    externalSubagent: z.boolean(),
    forkReplay: acpReplayPayloadSchema.nullable(),
    /** This session, not an inherited prefix, committed an ACP-produced answer. */
    acpReplaySeen: z.boolean(),
    /** The only provider this session's own requests were routed to; null before any, '' once they differ. */
    soleRequestProvider: z.string().nullable(),
    /** Sequence of the latest choice made by this session, excluding fork-inherited choices. */
    lastModelSelectionSeq: z.number().int().nonnegative().optional(),
    firstTurnOptions: firstTurnOptionsSchema.optional(),
    delegationInteraction: z.enum(delegationInteractions).nullable().optional(),
    legacyToolEnvironment: z.literal(true).optional(),
    preselectionRevision: z.number().int().positive().optional(),
    unsentModelSwitch: unsentModelSwitchSchema.extend({ failureSeq: z.number().int().nonnegative() }).optional(),
});
export function initialSessionFacts(inheritedEventCount = 0) {
    return {
        turnOpen: false,
        turnSeen: false,
        hasSemanticHistory: false,
        priorSemanticHistory: false,
        completedWithoutModel: false,
        openSteps: [],
        inheritedRemaining: inheritedEventCount,
        externalSubagent: false,
        forkReplay: null,
        acpReplaySeen: false,
        soleRequestProvider: null,
    };
}
/** Cleared choices must be absent for the Host's lossless JSON checkpoint. */
function withFirstTurnOptions(state, seq, options) {
    const { firstTurnOptions: _previous, ...rest } = state;
    return { ...rest, preselectionRevision: seq + 1, ...(options && { firstTurnOptions: options }) };
}
const semanticEventTypes = ['user/message', 'assistant/message', 'tool/call', 'tool/result', 'request/header'];
/** One committed event; unrelated events retain identity and no transcript is cached. */
export function applySessionFact(previous, event) {
    let state = previous;
    if (event.type === delegationInteractionRecord && event.ignorable === true && state.inheritedRemaining === 0) {
        const result = sessionFactsSchema.shape.delegationInteraction.safeParse(event.data?.interaction);
        if (result.success && result.data !== undefined)
            return { ...state, delegationInteraction: result.data };
    }
    if (event.type === firstTurnOptionsRecord && event.ignorable === true && !state.inheritedRemaining) {
        const parsed = firstTurnOptionsSchema.safeParse(event.data);
        if (parsed.success)
            return withFirstTurnOptions(state, event.seq, parsed.data.consumed ? undefined : parsed.data);
    }
    if (state.firstTurnOptions &&
        (acpReplayPayloadOf(event) !== undefined ||
            event.type === 'workspace-root/change' ||
            (event.type === 'model/selection' &&
                event.data?.provider !== state.firstTurnOptions.provider)))
        state = withFirstTurnOptions(state, event.seq);
    if (state.firstTurnOptions && event.type === 'model/selection') {
        const next = firstTurnOptionsForModel(state.firstTurnOptions, event.data?.model);
        if (next !== state.firstTurnOptions)
            state = withFirstTurnOptions(state, event.seq, next);
    }
    if (state.unsentModelSwitch !== undefined &&
        ['turn/start', 'agent/inbox/spliced', 'user/message', 'request/header', 'workspace-root/change'].includes(event.type)) {
        const { unsentModelSwitch: _settled, ...rest } = state;
        state = rest;
    }
    if (event.type === unsentModelSwitchRecord && event.ignorable === true && state.inheritedRemaining === 0) {
        const data = unsentModelSwitchSchema.safeParse(event.data);
        if (data.success &&
            state.turnOpen &&
            state.openSteps.some(({ turn, step }) => turn === data.data.turn && step === data.data.step))
            return { ...state, unsentModelSwitch: { ...data.data, failureSeq: event.seq } };
    }
    if (state.inheritedRemaining > 0)
        state = {
            ...state,
            inheritedRemaining: state.inheritedRemaining - 1,
            forkReplay: acpReplayPayloadOf(event) ?? (semanticEventTypes.includes(event.type) ? null : state.forkReplay),
        };
    if (previous.inheritedRemaining === 0 && !state.acpReplaySeen && acpReplayPayloadOf(event) !== undefined)
        state = { ...state, acpReplaySeen: true };
    if (event.type === 'request/header' && previous.inheritedRemaining === 0 && state.soleRequestProvider !== '') {
        const header = event.data?.header;
        const provider = typeof header?.config?.provider === 'string' ? header.config.provider : '';
        if (state.soleRequestProvider !== provider)
            state = { ...state, soleRequestProvider: state.soleRequestProvider === null ? provider : '' };
    }
    if (event.type === 'model/selection' && previous.inheritedRemaining === 0)
        state = { ...state, lastModelSelectionSeq: event.seq };
    if (event.type === 'turn/start')
        return { ...state, turnOpen: true, turnSeen: true, priorSemanticHistory: state.hasSemanticHistory };
    if (event.type === 'turn/end') {
        const reason = event.data?.reason;
        return {
            ...state,
            turnOpen: false,
            completedWithoutModel: state.completedWithoutModel ||
                (previous.inheritedRemaining === 0 &&
                    state.hasSemanticHistory &&
                    state.soleRequestProvider === null &&
                    reason?.kind === 'completed'),
        };
    }
    const data = typeof event.data === 'object' && event.data !== null ? event.data : {};
    // Pre-0.3 SSH selections used environment. DSH now reads only host and would
    // otherwise interpret such an event as local. Track only the last selection.
    if (event.type === 'workspace-root/change') {
        if (data.environment != null && data.host === undefined)
            return state.legacyToolEnvironment ? state : { ...state, legacyToolEnvironment: true };
        if (!state.legacyToolEnvironment)
            return state;
        const { legacyToolEnvironment: _cleared, ...rest } = state;
        return rest;
    }
    if (event.type === 'subagent/descriptor' && previous.inheritedRemaining === 0)
        return {
            ...state,
            externalSubagent: data.version === SUBAGENT_DESCRIPTOR_VERSION &&
                data.mode === 'one-shot' &&
                data.provider === EXTERNAL_SUBAGENT_DESCRIPTOR_PROVIDER,
        };
    if ((event.type === 'step/start' || event.type === 'step/end') &&
        typeof data.turn === 'number' &&
        typeof data.step === 'number') {
        const openSteps = state.openSteps.filter((step) => step.turn !== data.turn || step.step !== data.step);
        if (event.type === 'step/start')
            openSteps.push({ turn: data.turn, step: data.step, startSeq: event.seq, messageIds: [] });
        return { ...state, openSteps };
    }
    if (event.type === 'user/message' && typeof data.id === 'string' && data.id.length > 0) {
        const id = data.id;
        state = {
            ...state,
            openSteps: state.openSteps.map((step) => step.messageIds.includes(id)
                ? step
                : {
                    ...step,
                    messageIds: [...step.messageIds, id],
                    ...(data.source?.kind === 'user'
                        ? { directInput: step.directInput === undefined ? { id, seq: event.seq } : null }
                        : {}),
                }),
        };
    }
    if (semanticEventTypes.includes(event.type)) {
        if (!state.hasSemanticHistory)
            state = {
                ...state,
                hasSemanticHistory: true,
                priorSemanticHistory: state.turnSeen ? state.priorSemanticHistory : true,
            };
    }
    return state;
}
//# sourceMappingURL=session-facts.js.map