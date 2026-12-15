/** Provider-specific ACP delegation evidence normalized without creating UI or DSH sessions. */
import { nonTextContentFallback } from "../session/assistant-content.js";
export const EXTERNAL_CHILD_RESULT_PREVIEW_LIMIT = 4_000;
export const EXTERNAL_DELEGATION_PENDING_LIMIT = 64;
const NATIVE_CHILD_OMITTED_RESULT = '[ACP child result omitted after exceeding the 4000-character preview limit.]';
function record(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value) {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function number(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function contentText(value) {
    if (!Array.isArray(value))
        return '';
    return value
        .flatMap((item) => (record(item) && text(item.text) !== undefined ? [item.text] : []))
        .join('\n');
}
/** Keep native child output in protocol order while matching the root turn's
 * bounded, secret-safe fallback for content DSH cannot render directly. */
function nativeChildResultChunk(value) {
    if (!record(value))
        return undefined;
    if (value.type === 'text')
        return text(value.text);
    if (value.type !== 'image' && value.type !== 'audio' && value.type !== 'resource_link' && value.type !== 'resource')
        return undefined;
    try {
        return `\n\n${nonTextContentFallback(value)}\n\n`;
    }
    catch {
        // Production notifications have already passed ACP validation. Preserve
        // this normalizer's defensive unknown-input contract for isolated callers.
        return undefined;
    }
}
/** Stateful live-frame normalizer. Load/replay frames must never be fed here. */
export class ExternalDelegationNormalizer {
    profileKind;
    pending = new Map();
    constructor(profileKind) {
        this.profileKind = profileKind;
    }
    /** A bounded snapshot keyed by the exact origin tool call. */
    liveForToolCall(toolCallId) {
        return [...this.pending.entries()]
            .filter(([, pending]) => pending.toolCallId === toolCallId)
            .map(([key, pending]) => this.liveFact(key, pending, 'running', pending.startedAt));
    }
    /** A tool ending does not prove that its child ended. Resolve the live row
     * as unfinished while preserving the tool's own independent terminal state.
     * Keep the bounded pending identity until the child reports its own terminal
     * state or the parent prompt ends; a launcher can return before its child. */
    resolveToolCall(toolCallId, sourceToolStatus, observedAt) {
        const resolved = [];
        for (const [key, pending] of this.pending) {
            if (pending.toolCallId !== toolCallId)
                continue;
            resolved.push(this.liveFact(key, pending, 'unfinished', observedAt, sourceToolStatus));
        }
        return resolved;
    }
    /** The parent prompt can end while an external child is still running. Keep
     * that uncertainty explicit and release the turn-local tracker. */
    finishPrompt(observedAt) {
        const resolved = [...this.pending.entries()].map(([key, pending]) => this.liveFact(key, pending, 'unfinished', observedAt));
        this.pending.clear();
        return resolved;
    }
    liveFact(key, pending, status, observedAt, sourceToolStatus) {
        return {
            profileKind: this.profileKind,
            vendorDelegationKey: key,
            ...(pending.vendorChildId === undefined ? {} : { vendorChildId: pending.vendorChildId }),
            ...(pending.toolCallId === undefined ? {} : { sourceToolCallId: pending.toolCallId }),
            label: pending.label,
            status,
            observedStartedAt: pending.startedAt,
            observedAt,
            ...(sourceToolStatus === undefined ? {} : { sourceToolStatus }),
        };
    }
    track(key, pending) {
        if (this.pending.has(key) || this.pending.size >= EXTERNAL_DELEGATION_PENDING_LIMIT)
            return;
        this.pending.set(key, pending);
    }
    /** Normalize one complete notification. Claude's negotiated native child
     * lifecycle uses the notification session id to route child transcript
     * updates, so update-only normalization cannot represent it truthfully. */
    acceptNotification(notificationValue, observedAt) {
        if (!record(notificationValue))
            return undefined;
        const sessionId = text(notificationValue.sessionId);
        const update = record(notificationValue.update) ? notificationValue.update : undefined;
        if (update === undefined)
            return undefined;
        if (this.profileKind !== 'claude')
            return this.accept(update, observedAt);
        if (update.sessionUpdate === 'subagent_spawned') {
            const childId = text(update.subagentSessionId);
            const task = text(update.task);
            if (childId === undefined || task === undefined)
                return undefined;
            this.track(childId, {
                startedAt: observedAt,
                label: text(update.name) ?? 'Agent delegation',
                task,
                vendorChildId: childId,
                resultChunks: [],
            });
            return undefined;
        }
        if ((update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') &&
            sessionId !== undefined) {
            const pending = this.pending.get(sessionId);
            const chunk = nativeChildResultChunk(update.content);
            if (pending !== undefined && chunk !== undefined && update.sessionUpdate === 'agent_message_chunk') {
                // Suppress only the exact Claude tool handback of a streamed child reply.
                if (update.content?.type === 'text') {
                    if (record(update._meta?.claudeCode))
                        pending.hasClaudeText = true;
                    else if (pending.hasClaudeText && update._meta?.claudeCode === undefined &&
                        typeof update.messageId === 'string' &&
                        (/^toolu?_/.test(update.messageId) || update.messageId.endsWith(':handback')) &&
                        pending.resultChars === chunk.length && pending.resultChunks?.join('') === chunk)
                        return undefined;
                }
                // Keep the existing presentation budget before redaction. Once the
                // limit is exceeded, discard the whole preview: slicing raw text here
                // could split a secret token and make later redaction ineffective.
                if (pending.resultTruncated !== true) {
                    const nextChars = (pending.resultChars ?? 0) + chunk.length;
                    if (nextChars > EXTERNAL_CHILD_RESULT_PREVIEW_LIMIT) {
                        pending.resultChunks?.splice(0);
                        pending.resultChars = 0;
                        pending.resultTruncated = true;
                    }
                    else {
                        pending.resultChunks?.push(chunk);
                        pending.resultChars = nextChars;
                    }
                }
            }
            return undefined;
        }
        if (update.sessionUpdate === 'subagent_state_update') {
            const childId = text(update.subagentSessionId);
            const pending = childId === undefined ? undefined : this.pending.get(childId);
            if (childId === undefined || pending === undefined)
                return undefined;
            this.pending.delete(childId);
            const state = text(update.state);
            const status = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'failed';
            return {
                profileKind: 'claude',
                vendorDelegationKey: childId,
                vendorChildId: childId,
                label: pending.label,
                task: { text: pending.task, source: 'vendor-meta' },
                result: {
                    // This is a synthesized projection from live child notifications;
                    // ACP does not provide or persist the child's original DSH history.
                    text: pending.resultTruncated === true ? NATIVE_CHILD_OMITTED_RESULT : (pending.resultChunks?.join('') ?? ''),
                    source: 'verbatim-child-final',
                    completeness: 'final-output',
                },
                status,
                timing: { observedStartedAt: pending.startedAt, observedCompletedAt: observedAt, source: 'client-observed' },
                projectionEligible: status === 'completed',
            };
        }
        return this.accept(update, observedAt);
    }
    accept(updateValue, observedAt) {
        if (!record(updateValue))
            return undefined;
        if (this.profileKind === 'devin')
            return this.acceptDevin(updateValue, observedAt);
        if (this.profileKind === 'claude')
            return this.acceptClaude(updateValue, observedAt);
        return undefined;
    }
    acceptDevin(update, observedAt) {
        const meta = record(update._meta) ? update._meta : undefined;
        const started = record(meta?.['cognition.ai/subagent_started'])
            ? meta?.['cognition.ai/subagent_started']
            : undefined;
        if (started !== undefined) {
            const agentId = text(started.agentId);
            const task = text(started.task);
            if (agentId !== undefined && task !== undefined) {
                const toolCallId = text(update.toolCallId);
                this.track(agentId, {
                    startedAt: observedAt,
                    ...(toolCallId === undefined ? {} : { toolCallId }),
                    label: text(started.title) ?? 'Agent delegation',
                    task,
                    vendorChildId: agentId,
                });
            }
            return undefined;
        }
        const completed = record(meta?.['cognition.ai/subagent_completed'])
            ? meta?.['cognition.ai/subagent_completed']
            : undefined;
        if (completed === undefined)
            return undefined;
        const agentId = text(completed.agentId);
        const pending = agentId === undefined ? undefined : this.pending.get(agentId);
        const summary = text(completed.summary);
        if (agentId === undefined || pending === undefined || (completed.success !== false && summary === undefined))
            return undefined;
        this.pending.delete(agentId);
        return {
            profileKind: 'devin',
            vendorDelegationKey: agentId,
            ...(pending.toolCallId === undefined ? {} : { sourceToolCallId: pending.toolCallId }),
            vendorChildId: agentId,
            label: pending.label,
            task: { text: pending.task, source: 'vendor-meta' },
            result: { text: summary ?? '', source: 'agent-summary', completeness: 'summary' },
            status: completed.success === false ? 'failed' : 'completed',
            timing: { observedStartedAt: pending.startedAt, observedCompletedAt: observedAt, source: 'client-observed' },
            projectionEligible: completed.success !== false,
        };
    }
    acceptClaude(update, observedAt) {
        const meta = record(update._meta) ? update._meta : undefined;
        const claude = record(meta?.claudeCode) ? meta?.claudeCode : undefined;
        const callId = text(update.toolCallId);
        const rawInput = record(update.rawInput) ? update.rawInput : undefined;
        if (claude?.subagent === true && callId !== undefined && text(rawInput?.prompt) !== undefined) {
            this.track(callId, {
                startedAt: this.pending.get(callId)?.startedAt ?? observedAt,
                toolCallId: callId,
                label: text(rawInput?.description) ?? text(update.title) ?? 'Agent delegation',
                task: text(rawInput?.prompt),
            });
            return undefined;
        }
        const response = record(claude?.toolResponse) ? claude?.toolResponse : undefined;
        if (response === undefined || callId === undefined)
            return undefined;
        const pending = this.pending.get(callId);
        const agentId = text(response.agentId);
        const task = text(response.prompt) ?? pending?.task;
        const result = contentText(response.content);
        if (pending === undefined || agentId === undefined || task === undefined || result.length === 0)
            return undefined;
        this.pending.delete(callId);
        const usage = record(response.usage) ? response.usage : undefined;
        const duration = number(response.totalDurationMs);
        const inputTokens = number(usage?.input_tokens);
        const outputTokens = number(usage?.output_tokens);
        const cacheReadTokens = number(usage?.cache_read_input_tokens);
        const cacheWriteTokens = number(usage?.cache_creation_input_tokens);
        const totalTokens = number(response.totalTokens);
        return {
            profileKind: 'claude',
            vendorDelegationKey: agentId,
            sourceToolCallId: callId,
            vendorChildId: agentId,
            label: pending.label,
            task: { text: task, source: 'structured-tool-input' },
            result: { text: result, source: 'verbatim-child-final', completeness: 'final-output' },
            status: response.status === 'failed' ? 'failed' : response.status === 'cancelled' ? 'cancelled' : 'completed',
            ...(text(response.resolvedModel) === undefined
                ? {}
                : { model: { id: text(response.resolvedModel), source: 'agent-structured-live' } }),
            ...(usage === undefined && totalTokens === undefined
                ? {}
                : {
                    usage: {
                        ...(inputTokens === undefined ? {} : { inputTokens }),
                        ...(outputTokens === undefined ? {} : { outputTokens }),
                        ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
                        ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
                        ...(totalTokens === undefined ? {} : { totalTokens }),
                        source: 'agent-structured-live',
                    },
                }),
            timing: {
                observedStartedAt: pending.startedAt,
                observedCompletedAt: observedAt,
                ...(duration === undefined ? {} : { agentReportedDurationMs: duration }),
                source: duration === undefined ? 'client-observed' : 'mixed',
            },
            projectionEligible: response.status !== 'failed' && response.status !== 'cancelled',
        };
    }
}
//# sourceMappingURL=external-delegation.js.map