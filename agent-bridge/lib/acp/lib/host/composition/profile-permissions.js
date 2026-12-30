import { SessionId } from '@deepseek-ai/dsh-session/types';
import { createAcpNativePermissionHandler, NO_EXTERNAL_POLICY, } from "../../domain/policy/permissions.js";
import { createPermissionCheckAudit } from "../../domain/policy/events.js";
import { permissionCopy } from "../../domain/policy/permission-copy.js";
import { randomUUID } from 'node:crypto';
import { codexElicitationPolicyAvailable, codexQuestionNotes } from "../../agents/codex.js";
import { readExternalPolicyDecision } from "../../contract/permission-policy.js";
import { createAcpNativeElicitationHandler, } from "../../domain/policy/elicitation.js";
import { isClaudeQuestion, isOpenCodeQuestion } from "../../agents/compatibility.js";
/** Bind permissions and native questions to the current owner at request time. */
export function profilePermissionHandlers(sessionId, profile, runtime, host) {
    const handlePermission = async (params, signal, policy, context) => {
        const binding = host.questions();
        if (binding === undefined)
            return { outcome: { outcome: 'cancelled' } };
        let reviewed = false;
        const audit = host.sidecar === undefined
            ? undefined
            : {
                append: async (record) => {
                    await host.sidecar.append(SessionId(sessionId), record);
                    context?.onRecorded?.(record.data);
                    const phase = record.data.phase;
                    if (phase === 'ai-review-started' || phase === 'ai-review-result')
                        reviewed = true;
                    if (reviewed && (phase === 'ai-review-result' || phase === 'decided' || phase === 'decision-withdrawn')) {
                        host.reviewActivity.recorded(sessionId);
                    }
                },
            };
        const handle = (review, lifetime) => createAcpNativePermissionHandler({
            ...policy,
            ...review,
            ...(binding.isUnattended && { isUnattended: binding.isUnattended }),
            ...(binding.userQuestions === undefined ? {} : { userQuestions: binding.userQuestions }),
            ...(binding.permissionQuestions === undefined ? {} : { permissionQuestions: binding.permissionQuestions }),
            ...(binding.approval === undefined ? {} : { approval: binding.approval }),
            ...(runtime === undefined ? {} : { permissionProfile: runtime }),
            ...(runtime === 'antigravity' ? { nativeQuestionProfile: 'antigravity' } : {}),
            getAgent: binding.getAgent,
            ...(context && { requestCurrent: context.current }),
            ...(binding.locale === undefined ? {} : { locale: binding.locale }),
            ...(audit === undefined ? {} : { audit }),
            log: (message) => host.log?.(message, { operation: 'permission' }),
            ...(binding.onUnavailable === undefined ? {} : { onUnavailable: binding.onUnavailable }),
        })(params, lifetime);
        if (policy?.humanReviewOnly)
            return handle({ humanReviewOnly: true }, signal);
        const review = host.reviewScope();
        if (context && signal && review?.enabled) {
            const models = runtime === 'devin' ? host.reviewModels() : undefined;
            return review.handle(profile, context, binding.locale, signal, handle, models, (signal, requestId, reviewer) => {
                const activity = host.reviewActivity.start(sessionId, signal);
                const trace = host.diagnosticTrace;
                if (!trace?.enabled() || !requestId)
                    return activity;
                const correlation = {
                    sessionId: trace.id('dsh-session', sessionId) ?? 'unavailable',
                    requestId: trace.id('permission-request', requestId) ?? 'unavailable',
                    reviewer,
                };
                const inference = {
                    requestAttempt: () => trace.emit({ type: 'approval-review/request-attempt', ...correlation }),
                    usage: (counts) => trace.emit({ type: 'approval-review/usage', ...correlation, ...counts }),
                };
                return { ...activity, inference };
            });
        }
        return handle({}, signal);
    };
    return {
        onPermissionRequest: (params, signal, onPolicyDenial, context, verifiedToolName, hints) => handlePermission(params, signal, {
            ...hints,
            ...(onPolicyDenial && { onPolicyDenial }),
            ...(verifiedToolName !== undefined && { verifiedToolName }),
        }, context),
        onPermissionCheck: async (check, request) => {
            await host.sidecar?.append(SessionId(sessionId), {
                kind: 'permission',
                time: Date.now(),
                data: createPermissionCheckAudit(check, request.sessionId, request.toolCall.toolCallId),
            });
        },
        unattendedQuestionReason: (hostToolName) => {
            const binding = host.questions();
            if (!binding?.isUnattended?.())
                return undefined;
            const copy = permissionCopy(binding.locale);
            return hostToolName === undefined ? copy.unattendedQuestion : copy.unattendedPermission(hostToolName);
        },
        onElicitationRequest: async (params, signal, hostToolName, hostToolCall, agentTool, humanQuestionAllowed) => {
            const nativeSessionId = params.sessionId;
            const binding = host.questions();
            if (binding?.userQuestions === undefined)
                return { action: 'cancel' };
            const customFields = hostToolName === undefined ? codexQuestionNotes(agentTool?.agentName, params) : undefined;
            const canAsk = customFields
                ? () => !binding.isUnattended?.() && humanQuestionAllowed?.() !== false
                : humanQuestionAllowed;
            return await createAcpNativeElicitationHandler({
                ...(canAsk && { humanQuestionAllowed: canAsk }),
                ...(isOpenCodeQuestion(agentTool?.agentName, params, agentTool?.toolCall) && { pairedQuestion: 'opencode' }),
                ...(isClaudeQuestion(agentTool?.agentName, params, agentTool?.toolCall) && { pairedQuestion: 'claude' }),
                customFields,
                userQuestions: binding.userQuestions,
                ...(binding.permissionQuestions === undefined ? {} : { permissionQuestions: binding.permissionQuestions }),
                getAgent: binding.getAgent,
                ...(binding.onUnavailable === undefined ? {} : { onUnavailable: binding.onUnavailable }),
                ...(binding.locale === undefined ? {} : { locale: binding.locale }),
                ...(hostToolName === undefined ? {} : { hostToolName }),
                ...(hostToolName && hostToolCall && { hostToolCall }),
                ...(hostToolName === undefined || hostToolCall === undefined || binding.approval === undefined
                    ? {}
                    : {
                        ...(runtime === 'codex' &&
                            typeof nativeSessionId === 'string' &&
                            binding.approval.evaluateElicitation &&
                            codexElicitationPolicyAvailable(agentTool?.agentName, params, hostToolCall) && {
                            evaluateOnce: async (agent) => {
                                const requestId = `dsh-acp-elicitation-${randomUUID()}`;
                                const result = await binding.approval.evaluateElicitation({
                                    requestId,
                                    profile: 'codex',
                                    agent,
                                    params,
                                    toolCall: hostToolCall,
                                    dshTool: { name: hostToolName },
                                    ...(signal && { signal }),
                                });
                                if (result === NO_EXTERNAL_POLICY)
                                    return 'not-applicable';
                                const { decision } = readExternalPolicyDecision(result);
                                await host.sidecar?.append(SessionId(sessionId), {
                                    kind: 'permission',
                                    data: {
                                        phase: 'elicitation-policy',
                                        requestId,
                                        agentSessionId: nativeSessionId,
                                        toolCallId: hostToolCall.toolCallId,
                                        toolName: hostToolName,
                                        decision,
                                    },
                                });
                                return decision;
                            },
                        }),
                        approveDelegatedOnce: async (approvalSignal) => {
                            const scope = params;
                            if (typeof scope.sessionId !== 'string')
                                return false;
                            const raw = hostToolCall.rawInput;
                            const response = await handlePermission({
                                sessionId: scope.sessionId,
                                toolCall: {
                                    ...hostToolCall,
                                    name: hostToolName,
                                    title: hostToolName,
                                    ...(hostToolName === 'bash' ? { kind: 'execute' } : {}),
                                    rawInput: raw?.arguments ?? hostToolCall.rawInput,
                                },
                                options: [
                                    { optionId: 'once', kind: 'allow_once', name: 'Allow once' },
                                    { optionId: 'reject', kind: 'reject_once', name: 'Reject' },
                                ],
                            }, approvalSignal, { syntheticApproval: true });
                            return response.outcome.outcome === 'selected' && response.outcome.optionId === 'once';
                        },
                    }),
            })(params, signal);
        },
    };
}
//# sourceMappingURL=profile-permissions.js.map