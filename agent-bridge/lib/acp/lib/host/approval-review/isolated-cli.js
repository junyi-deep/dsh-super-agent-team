import { ApprovalReviewError, supportsLocalApprovalReview, } from "../../contract/approval-review.js";
import { reviewDeadline } from "./deadline.js";
import { reviewPrompt } from "./decision.js";
/** Each request starts its own process. Unload aborts and drains every in-flight worker. */
export class IsolatedCliReviewer {
    subprocess;
    warn;
    lifetime = new AbortController();
    active = new Set();
    constructor(subprocess, warn) {
        this.subprocess = subprocess;
        this.warn = warn;
    }
    async review(request) {
        if (this.subprocess.localExecution !== true ||
            !supportsLocalApprovalReview(process.platform) ||
            !this.accepts(request))
            throw new ApprovalReviewError('review-unavailable');
        request.signal.throwIfAborted();
        this.lifetime.signal.throwIfAborted();
        const prompt = reviewPrompt(request.task, request.toolCall, request.locale);
        const deadline = reviewDeadline(request.signal, this.lifetime.signal, 20_000);
        const work = this.run({ ...request, signal: deadline.signal, beforeInference: () => deadline.beforeInference(request.beforeInference) }, prompt);
        this.active.add(work);
        try {
            const decision = await work;
            deadline.signal.throwIfAborted();
            return decision;
        }
        catch (error) {
            deadline.signal.throwIfAborted();
            throw error instanceof ApprovalReviewError ? error : new ApprovalReviewError('review-unavailable');
        }
        finally {
            deadline.close();
            this.active.delete(work);
        }
    }
    async dispose() {
        this.lifetime.abort();
        await Promise.allSettled([...this.active]);
    }
}
//# sourceMappingURL=isolated-cli.js.map