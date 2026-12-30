/** Convert ACP notifications into the activity records presented by the Host. */
import path from 'node:path';
import { redactActivityValue, redactSecretText } from "../../domain/observability/redaction.js";
import { activityPresentation } from "../../domain/policy/activity-presentation.js";
import { ACP_ACTIVITY_RAW_MAX } from "../../persistence/sidecar.js";
import { matchesFileInput } from "../tools/file-diff-receipts.js";
export function activityRawDetail(value) {
    if (value === undefined)
        return '';
    try {
        return JSON.stringify(redactActivityValue(value, 4_096));
    }
    catch {
        return '[activity detail unavailable]';
    }
}
export function activityStatus(value) {
    if (value === 'completed')
        return 'completed';
    if (value === 'failed')
        return 'failed';
    if (value === 'cancelled')
        return 'cancelled';
    if (value === 'unfinished')
        return 'unfinished';
    return 'running';
}
export function isTerminalActivityStatus(value) {
    return value === 'completed' || value === 'failed' || value === 'cancelled' || value === 'unfinished';
}
function normalizeActivityContent(parentId, content, status) {
    if (typeof content !== 'object' || content === null)
        return undefined;
    const item = content;
    if (item.type === 'diff') {
        const name = typeof item.path === 'string' ? path.basename(item.path) : 'file';
        const display = activityPresentation(content, 'diff');
        return {
            activityId: `${parentId}:diff`,
            kind: 'diff',
            status,
            presentation: `File change · ${name}`,
            rawDetail: activityRawDetail(content),
            ...(display === undefined ? {} : { display }),
        };
    }
    if (item.type === 'terminal')
        return {
            activityId: `${parentId}:terminal`,
            kind: 'terminal',
            status,
            presentation: 'Terminal activity',
            rawDetail: activityRawDetail(content),
        };
    if (item.type === 'resource' || item.type === 'resource_link' || item.type === 'image' || item.type === 'audio')
        return {
            activityId: `${parentId}:resource`,
            kind: 'resource',
            status,
            presentation: 'Agent resource',
            rawDetail: activityRawDetail(content),
        };
    return {
        activityId: `${parentId}:content`,
        kind: 'other',
        status,
        presentation: 'Tool output',
        rawDetail: activityRawDetail(content),
    };
}
export function activitiesForNotification(notification, fallbackId, toolCall, externalDelegations = [], toolSource, hostControlOutcome) {
    const update = notification.update;
    const type = update.sessionUpdate;
    if (type === 'tool_call' || type === 'tool_call_update') {
        const toolId = toolCall?.callId ?? (typeof update.toolCallId === 'string' ? update.toolCallId : fallbackId);
        const status = activityStatus(toolCall?.status ?? update.status);
        const agentTitle = typeof toolCall?.title === 'string' && toolCall.title.length > 0
            ? toolCall.title
            : typeof toolCall?.name === 'string' && toolCall.name.length > 0
                ? toolCall.name
                : undefined;
        const detail = toolCall ?? update;
        const file = toolCall?.hostFileDiff;
        const applied = file &&
            status === 'completed' &&
            !toolSource &&
            !toolCall.hostProgramCalls &&
            (detail.name == null || detail.name === file.name) &&
            (detail.kind == null || detail.kind === 'edit' || detail.kind === 'other') &&
            (toolCall.content == null ||
                (Array.isArray(toolCall.content) &&
                    !toolCall.content.some((item) => isPlainRecord(item) && item.type === 'diff'))) &&
            matchesFileInput(file, detail.rawInput, toolCall.locations)
            ? file
            : undefined;
        const display = applied
            ? { diffs: applied.diffs, hostFileTool: applied.name }
            : activityPresentation({ content: detail.content }, 'tool');
        const result = [
            {
                ...(display === undefined ? {} : { display }),
                activityId: `tool:${toolId}`,
                kind: 'tool',
                status,
                presentation: agentTitle ?? 'Agent tool activity',
                rawDetail: toolActivityRawDetail({
                    ...(agentTitle === undefined ? { titleSource: 'adapter-fallback' } : {}),
                    toolKind: detail.kind,
                    toolName: detail.name,
                    ...(toolSource === undefined ? {} : { toolSource }),
                    ...(toolCall?.hostProgramCalls && { hostProgramCalls: toolCall.hostProgramCalls }),
                    ...(hostControlOutcome === undefined ? {} : { hostControlOutcome }),
                    rawInput: detail.rawInput,
                    rawOutput: detail.rawOutput,
                    locations: detail.locations,
                    content: detail.content,
                    ...(detail.providerStatus === undefined ? {} : { providerStatus: detail.providerStatus }),
                }, externalDelegations),
            },
        ];
        if (Array.isArray(detail.content)) {
            for (const [index, content] of detail.content.entries()) {
                const normalized = normalizeActivityContent(`part:${toolId}:${String(index)}`, content, status);
                if (normalized !== undefined)
                    result.push(normalized);
            }
        }
        return result;
    }
    if (type === 'plan_update' || type === 'plan_removed')
        return []; // Owned by the session-scoped plan reducer.
    if (type === 'plan') {
        const plan = Array.isArray(update.entries) ? update.entries : undefined;
        const planId = isPlainRecord(update._meta) && typeof update._meta.activityId === 'string' ? update._meta.activityId : 'session';
        const display = activityPresentation(plan, 'plan');
        const complete = display?.plan !== undefined && display.plan.every((entry) => entry.status === 'completed');
        return [
            {
                activityId: `plan:${planId}`,
                kind: 'plan',
                status: complete ? 'completed' : 'running',
                presentation: 'Agent plan',
                rawDetail: activityRawDetail(plan),
                ...(display === undefined ? {} : { display }),
            },
        ];
    }
    if (type === 'delegated' || type === 'subagent')
        return [
            {
                activityId: `delegated:${typeof update.activityId === 'string' ? update.activityId : fallbackId}`,
                kind: 'delegated',
                status: activityStatus(update.status),
                presentation: 'Delegated Agent activity',
                rawDetail: activityRawDetail(update),
            },
        ];
    if (type === 'subagent_spawned')
        return [
            {
                activityId: `delegated:${typeof update.subagentSessionId === 'string' ? update.subagentSessionId : fallbackId}`,
                kind: 'delegated',
                status: 'running',
                presentation: typeof update.name === 'string' && update.name.length > 0 ? update.name : 'Agent delegation',
                rawDetail: activityRawDetail({ task: update.task, capabilities: update.capabilities }),
            },
        ];
    if (type === 'subagent_state_update')
        return [
            {
                activityId: `delegated:${typeof update.subagentSessionId === 'string' ? update.subagentSessionId : fallbackId}`,
                kind: 'delegated',
                status: update.state === 'completed' ? 'completed' : update.state === 'cancelled' ? 'cancelled' : 'failed',
                presentation: 'Agent delegation',
                rawDetail: activityRawDetail({ state: update.state }),
            },
        ];
    if (type === 'compaction_update' || type === 'compaction_summary_chunk' || type === 'cursor_update' ||
        type === 'agent_message_chunk' ||
        type === 'agent_thought_chunk' ||
        type === 'user_message_chunk' ||
        type === 'config_option_update' ||
        type === 'current_mode_update' ||
        type === 'available_commands_update' ||
        type === 'usage_update' ||
        type === 'session_info_update')
        return [];
    return [
        {
            activityId: `other:${fallbackId}`,
            kind: 'other',
            status: 'completed',
            presentation: 'Agent activity',
            rawDetail: activityRawDetail(update),
        },
    ];
}
export function withExternalDelegations(activity, delegations) {
    if (activity.kind !== 'tool' || delegations.length === 0)
        return activity;
    let detail = activity.rawDetail;
    try {
        detail = JSON.parse(activity.rawDetail ?? 'null');
    }
    catch {
        /* Preserve the existing detail as a value if it was not valid JSON. */
    }
    const detailRecord = isPlainRecord(detail) ? detail : { toolDetail: detail };
    return {
        ...activity,
        rawDetail: toolActivityRawDetail(detailRecord, delegations),
    };
}
function toolActivityRawDetail(detail, delegations) {
    if (delegations.length === 0) {
        const raw = activityRawDetail(detail);
        if (raw.length <= ACP_ACTIVITY_RAW_MAX || !detail.hostProgramCalls)
            return raw;
        // Clipping the serialized JSON would also discard every settled subcall.
        const compact = {
            toolName: detail.toolName === 'cua_run_code' ? 'cua_run_code' : 'run_code',
            hostProgramCalls: detail.hostProgramCalls,
            detailsOmitted: true,
        };
        const withInput = activityRawDetail({ ...compact, rawInput: detail.rawInput });
        return withInput.length <= ACP_ACTIVITY_RAW_MAX ? withInput : activityRawDetail(compact);
    }
    const externalDelegationDetails = compactExternalDelegationDetails(delegations);
    const rawDetail = activityRawDetail({ ...detail, externalDelegations: externalDelegationDetails });
    if (rawDetail.length <= ACP_ACTIVITY_RAW_MAX)
        return rawDetail;
    const compact = (labelLimit, toolNameLimit, toolKindLimit) => activityRawDetail({
        ...(detail.titleSource === 'adapter-fallback' ? { titleSource: 'adapter-fallback' } : {}),
        ...(typeof detail.toolKind === 'string'
            ? { toolKind: boundedExternalPreview(detail.toolKind, toolKindLimit) }
            : {}),
        ...(typeof detail.toolName === 'string'
            ? { toolName: boundedExternalPreview(detail.toolName, toolNameLimit) }
            : {}),
        externalDelegations: compactExternalDelegationDetails(delegations, labelLimit),
        detailsOmitted: true,
    });
    for (const [labelLimit, toolNameLimit, toolKindLimit] of [
        [24, 96, 32],
        [8, 32, 16],
    ]) {
        const fallback = compact(labelLimit, toolNameLimit, toolKindLimit);
        if (fallback.length <= ACP_ACTIVITY_RAW_MAX)
            return fallback;
    }
    // All bounded Agent-controlled strings can be omitted if escaping still made
    // the verbose fallback unexpectedly large; every child status remains.
    return activityRawDetail({
        ...(detail.titleSource === 'adapter-fallback' ? { titleSource: 'adapter-fallback' } : {}),
        externalDelegations: compactExternalDelegationDetails(delegations, 0),
        detailsOmitted: true,
    });
}
/** The row owns the exact source tool id, so its persisted child facts need only
 * the small fields the read-only presentation consumes. Keep Agent labels as
 * verbatim metadata until this display boundary, then cap them for both the
 * 16 KiB activity envelope and the native tool name. */
function compactExternalDelegationDetails(delegations, labelLimit = 96) {
    return delegations.map(({ label, status }) => ({
        label: boundedExternalPreview(label, labelLimit),
        status,
    }));
}
function boundedExternalPreview(value, maxCodePoints) {
    const safe = redactSecretText(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
    return Array.from(safe, (point) => point.length === 1 && point.charCodeAt(0) >= 0xd800 && point.charCodeAt(0) <= 0xdfff ? '�' : point)
        .slice(0, maxCodePoints)
        .join('');
}
function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
//# sourceMappingURL=notification-activities.js.map