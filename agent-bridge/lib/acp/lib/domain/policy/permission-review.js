import { reviewOperationDetail, safeReviewExplanation } from "../../contract/review-operation-detail.js";
import { reviewOperation } from "../../contract/review-history.js";
import { randomUUID } from 'node:crypto';
import { devinChangesPermissionMode } from "../../contract/devin-review.js";
import { ApprovalReviewError } from "../../contract/approval-review.js";
import { redactSecretText, permissionOperationHash } from "./events.js";
function reviewText(value) {
    return redactSecretText(value)
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
        .trim()
        .slice(0, 512);
}
export function automaticOnceOption(options, kind, devin) {
    const choices = options.filter((option) => option.kind === kind);
    if (choices.length !== 1)
        return undefined;
    const choice = choices[0];
    if (kind === 'allow_once' && devin && devinChangesPermissionMode(choice.optionId))
        return undefined;
    return choice;
}
/** Only the live, durably audited request can consume a reviewer's one-time grant. */
export async function reviewPermissionRisk(reviewer, params, toolCall, requestId, current, append, now, signal) {
    if (toolCall.toolCallId !== params.toolCall.toolCallId)
        return { kind: 'human', reason: (copy) => copy.reviewUnavailable };
    const choice = automaticOnceOption(params.options, 'allow_once', reviewer.actor === 'devin');
    if (!choice)
        return { kind: 'human', reason: (copy) => copy.reviewNoOnce };
    const highRiskAction = reviewer.highRiskAction ?? 'ask';
    const reject = automaticOnceOption(params.options, 'reject_once', reviewer.actor === 'devin');
    if (highRiskAction === 'deny' && !reject)
        return { kind: 'human', reason: (copy) => copy.reviewNoRejectOnce };
    const auditUnavailable = { kind: 'human', reason: (copy) => copy.reviewAuditUnavailable };
    if (!append)
        return auditUnavailable;
    const operation = reviewOperation(toolCall.kind);
    const detail = reviewOperationDetail(toolCall);
    const attempt = {
        ...(operation && { operation }),
        ...(detail && { detail }),
        requestId,
        attemptId: randomUUID(),
        agentSessionId: params.sessionId,
        toolCallId: params.toolCall.toolCallId,
        actorAgent: reviewer.actor,
        actorProfileId: reviewText(reviewer.actorProfileId),
        ...(reviewer.actorIdentity && { actorIdentity: reviewer.actorIdentity }),
        reviewAgent: reviewer.agent,
        reviewProfileId: reviewText(reviewer.reviewProfileId),
        ...(reviewer.reviewIdentity && { reviewIdentity: reviewer.reviewIdentity }),
        model: reviewText(reviewer.model),
        policyVersion: reviewText(reviewer.policyVersion),
        highRiskAction,
        operationHash: permissionOperationHash(toolCall),
        operationHashVersion: 2,
    };
    if (!(await append({ ...attempt, phase: 'ai-review-started' })))
        return auditUnavailable;
    const started = now();
    const cancelled = { status: 'cancelled' };
    let result = cancelled;
    if (current()) {
        try {
            const review = await reviewer.review(toolCall, signal, requestId);
            const reason = safeReviewExplanation(review?.reason);
            const taskScope = review?.authorization;
            const alternative = safeReviewExplanation(review?.alternative);
            result =
                reason &&
                    (taskScope === 'within_scope' || taskScope === 'conflicts' || taskScope === 'unclear') &&
                    (review.risk === 'high' || review.risk === 'not_high' || review.risk === 'unknown')
                    ? {
                        status: review.risk,
                        ...(review.effect && { effect: review.effect }),
                        taskScope,
                        reason,
                        ...(alternative && { alternative }),
                    }
                    : { status: 'error', failureCode: 'invalid-response' };
        }
        catch (error) {
            result =
                error instanceof Error && error.name === 'TimeoutError'
                    ? { status: 'timeout' }
                    : { status: 'error', failureCode: error instanceof ApprovalReviewError ? error.code : 'review-unavailable' };
        }
    }
    if (!current())
        result = cancelled;
    const facts = { ...attempt, phase: 'ai-review-result', durationMs: Math.max(0, now() - started) };
    const stored = await append({ ...facts, ...result });
    if (!current() || result.status === 'cancelled')
        return { kind: 'cancel' };
    if (!stored)
        return auditUnavailable;
    if (reviewer.intentCurrent?.() === false)
        return { kind: 'human', reason: (copy) => copy.reviewUnavailable };
    if (result.status === 'error') {
        const code = result.failureCode ?? 'review-unavailable';
        return { kind: 'human', reason: (copy) => copy.reviewFailures[code] };
    }
    if (result.status === 'timeout')
        return { kind: 'human', reason: (copy) => copy.reviewTimeout };
    if (reviewer.modelAvailable?.() === false)
        return { kind: 'human', reason: (copy) => copy.reviewFailures['model-unavailable'] };
    const explanation = (copy) => result.alternative ? copy.reviewAlternative(result.reason, result.alternative) : result.reason;
    if (result.status === 'unknown')
        return { kind: 'human', reason: (copy) => copy.reviewEffectUnknown(explanation(copy)) };
    if (result.taskScope === 'unclear')
        return { kind: 'human', reason: (copy) => copy.reviewScopeUnclear(explanation(copy)) };
    if (result.status === 'not_high' && result.taskScope === 'within_scope')
        return { kind: 'allow', optionId: choice.optionId };
    if (highRiskAction === 'deny' && reject)
        return {
            kind: 'deny',
            optionId: reject.optionId,
            reason: result.reason,
            ...(result.alternative && { alternative: result.alternative }),
        };
    return {
        kind: 'human',
        reason: (copy) => result.taskScope === 'conflicts'
            ? copy.reviewScopeConflict(explanation(copy))
            : copy.reviewHighRisk(explanation(copy)),
    };
}
//# sourceMappingURL=permission-review.js.map