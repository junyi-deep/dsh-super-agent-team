import { readReviewOperationDetail, safeReviewExplanation } from "../../contract/review-operation-detail.js";
import { isReviewDecision } from "../../domain/policy/events.js";
/** Correlate the audit commit with the response that passed this exact request's final runtime guards. */
export function observeReviewReply(publish) {
    let review;
    let selected;
    let published;
    const emit = (reply) => {
        if (!review || published === reply || published === 'withdrawn')
            return;
        published = reply;
        try {
            const detail = readReviewOperationDetail(review.detail);
            const reason = reply === 'reject_once' && 'reason' in review && safeReviewExplanation(review.reason);
            const alternative = reply === 'reject_once' && 'alternative' in review && safeReviewExplanation(review.alternative);
            publish({
                requestId: review.requestId,
                toolCallId: review.toolCallId,
                ...(review.operation && { operation: review.operation }),
                ...(detail && { detail }),
                judgment: review.status,
                ...('taskScope' in review && review.taskScope && { scope: review.taskScope }),
                reply,
                ...(reason && { reason }),
                ...(alternative && { alternative }),
            });
        }
        catch {
            // A retired presentation must not change the reply or a committed withdrawal.
        }
    };
    return {
        recorded(data) {
            if (data.phase === 'ai-review-result') {
                review = data;
                return;
            }
            if (!review ||
                !('requestId' in data) ||
                !('toolCallId' in data) ||
                data.requestId !== review.requestId ||
                data.toolCallId !== review.toolCallId ||
                data.agentSessionId !== review.agentSessionId)
                return;
            if (data.phase === 'decision-withdrawn' && selected)
                emit('withdrawn');
            if (data.phase !== 'decided')
                return;
            selected =
                data.outcome === 'selected' &&
                    isReviewDecision(data.decisionVia) &&
                    typeof data.optionId === 'string' &&
                    (data.selectedOptionKind === 'allow_once' || data.selectedOptionKind === 'reject_once')
                    ? { optionId: data.optionId, kind: data.selectedOptionKind }
                    : undefined;
        },
        delivered(response) {
            if (selected && response.outcome.outcome === 'selected' && response.outcome.optionId === selected.optionId)
                emit(selected.kind);
        },
    };
}
//# sourceMappingURL=review-reply-activity.js.map