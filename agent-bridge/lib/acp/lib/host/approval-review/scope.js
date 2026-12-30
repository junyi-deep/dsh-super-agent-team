import { matchesAgentPeer } from "../../contract/agent-peer.js";
import { withReviewSignal } from "./deadline.js";
import { APPROVAL_REVIEW_POLICY_VERSION } from "./decision.js";
import { DevinReviewer } from "./devin/reviewer.js";
import { ClaudeReviewer } from "./claude/index.js";
import { CodeBuddyReviewer } from "./codebuddy/index.js";
import { CodexReviewer } from "./codex/index.js";
import { cliReviewer, reviewModelValidators } from "../../contract/review-cli.js";
import { OpenCodeReviewer } from "./opencode/reviewer.js";
import { verifyOpenCodeActorOrigin } from "./opencode/review-config.js";
import { isOpenCodeReviewTool } from "../../contract/opencode-review.js";
import { acpDeclaredModelRoute } from "../../contract/model-selection.js";
import { ApprovalReviewError, approvalActor, supportsLocalApprovalReview, } from "../../contract/approval-review.js";
import { discardPermissionResponse, validatePermissionResponse, } from "../../domain/policy/permissions.js";
import { reviewIdentity } from "../../domain/session/review-identity.js";
import { profileLaunchIdentityHash } from "../../domain/session/launch-fingerprint.js";
/** One business profile owns its permission lifetimes, even when another profile supplies the reviewer. */
export class ApprovalReviewScope {
    id;
    spawnReviewer;
    warn;
    localExecution;
    verifyActorOrigin;
    active;
    pending = new Set();
    constructor(id, spawnReviewer, warn, localExecution = true, verifyActorOrigin = verifyOpenCodeActorOrigin) {
        this.id = id;
        this.spawnReviewer = spawnReviewer;
        this.warn = warn;
        this.localExecution = localExecution;
        this.verifyActorOrigin = verifyActorOrigin;
    }
    static forProfile(id, seam, warn) {
        return new ApprovalReviewScope(id, (agent) => {
            switch (agent) {
                case 'devin':
                    return new DevinReviewer(seam, warn);
                case 'opencode':
                    return new OpenCodeReviewer(seam, warn);
                case 'claude':
                    return new ClaudeReviewer(seam, warn);
                case 'codex':
                    return new CodexReviewer(seam, warn);
                case 'codebuddy':
                    return new CodeBuddyReviewer(seam, warn);
            }
        }, warn, seam.localExecution === true);
    }
    get enabled() {
        return this.active !== undefined;
    }
    get actor() {
        return this.active?.actor;
    }
    get reviewModel() {
        return this.active?.model || undefined;
    }
    get reviewerUnavailable() {
        return this.active !== undefined && (!this.active.reviewer || this.modelMissing(this.active));
    }
    modelMissing(route, legacyModels) {
        if (route.native)
            return !route.native.current();
        if (route.profile && reviewIdentity(route.reviewerId, route.profile) !== route.reviewerIdentity)
            return true;
        const models = route.checkedModels ? route.checkedModels() : legacyModels;
        return !!route.model && models !== undefined && !models.some((m) => m.id === acpDeclaredModelRoute(route.model));
    }
    configure(profile, model, destination, highRiskAction = 'ask') {
        const candidate = profile && approvalActor(this.id, profile);
        const actor = candidate === 'claude' && destination?.includeClaude !== true ? undefined : candidate;
        const actorIdentity = profile && actor && model !== undefined ? profileLaunchIdentityHash(this.id, profile) : undefined;
        const reviewerId = destination?.profileId ?? this.id;
        const reviewerProfile = destination === undefined ? profile : destination.profile;
        const reviewerIdentity = destination?.identity ?? actorIdentity;
        const reviewer = destination?.native
            ? 'dsh'
            : reviewerProfile && reviewerIdentity === reviewIdentity(reviewerId, reviewerProfile)
                ? cliReviewer(reviewerId, reviewerProfile)
                : undefined;
        const previous = this.active;
        if (previous &&
            previous.actorIdentity === actorIdentity &&
            previous.reviewerId === reviewerId &&
            previous.reviewerIdentity === reviewerIdentity &&
            previous.reviewer === reviewer &&
            previous.model === model &&
            previous.highRiskAction === highRiskAction &&
            Boolean(previous.checkedModels) === Boolean(destination))
            return false;
        this.active =
            actor && actorIdentity && reviewerIdentity && model !== undefined
                ? {
                    actor,
                    highRiskAction,
                    actorIdentity,
                    reviewer,
                    reviewerId,
                    reviewerIdentity,
                    profile: reviewerProfile,
                    native: destination?.native,
                    model,
                    checkedModels: destination?.checkedModels,
                    lifetime: new AbortController(),
                }
                : undefined;
        if (previous) {
            previous.lifetime.abort();
            if (previous.worker)
                this.track(previous.worker.dispose().catch(() => this.warn('ACP review process cleanup failed')));
        }
        return previous !== this.active;
    }
    handle(profile, context, locale, promptSignal, handler, checkedDevinModels, trackReview) {
        const active = this.active;
        if (!active)
            return handler({}, promptSignal);
        const signal = AbortSignal.any([promptSignal, active.lifetime.signal]);
        const respond = (settings) => this.track(handler(settings, signal).then((result) => signal.aborted || !context.current() ? discardPermissionResponse(result) : validatePermissionResponse(result)));
        const task = context.task();
        const model = active.model || context.sessionModel;
        const operation = active.actor === 'claude' ? context.claudeOperation : context.toolCall;
        if (!operation || context.humanOnly || (active.actor === 'opencode' && !isOpenCodeReviewTool(operation.name)))
            return respond({ humanReviewOnly: true });
        if (!task ||
            !this.localExecution ||
            !supportsLocalApprovalReview(process.platform) ||
            profileLaunchIdentityHash(this.id, profile) !== active.actorIdentity ||
            !model ||
            !matchesAgentPeer(active.actor, context.agent) ||
            (active.actor === 'opencode' && !context.verifiedActorCwd))
            return respond({ humanReviewOnly: 'review-unavailable' });
        const reviewer = active.reviewer;
        const reviewerProfile = active.profile;
        if (!reviewer ||
            (reviewer === 'dsh' ? !active.native : !reviewerProfile || !reviewModelValidators[reviewer](model)) ||
            this.modelMissing(active, checkedDevinModels))
            return respond({ humanReviewOnly: 'review-model-unavailable' });
        const riskReviewer = {
            highRiskAction: active.highRiskAction,
            actor: active.actor,
            actorProfileId: this.id,
            actorIdentity: active.actorIdentity,
            agent: reviewer,
            reviewProfileId: active.reviewerId,
            reviewIdentity: active.reviewerIdentity,
            model,
            policyVersion: APPROVAL_REVIEW_POLICY_VERSION,
            toolCall: operation,
            ...(context.intentCurrent && { intentCurrent: context.intentCurrent }),
            modelAvailable: () => !this.modelMissing(active, checkedDevinModels),
            review: async (toolCall, _signal, requestId) => {
                const actorCwd = active.actor === 'opencode' ? context.verifiedActorCwd : undefined;
                const assertCurrent = () => {
                    signal.throwIfAborted();
                    if (!context.current() || context.intentCurrent?.() === false)
                        throw new ApprovalReviewError('review-unavailable');
                    if (this.modelMissing(active, checkedDevinModels))
                        throw new ApprovalReviewError('model-unavailable');
                };
                assertCurrent();
                let actorUnavailable = false;
                const verifyActor = async () => {
                    assertCurrent();
                    if (actorCwd) {
                        try {
                            await this.verifyActorOrigin(profile, actorCwd);
                        }
                        catch (error) {
                            actorUnavailable = true;
                            throw error;
                        }
                    }
                    assertCurrent();
                };
                const activity = trackReview?.(signal, requestId, reviewer);
                let failure;
                try {
                    const input = {
                        task,
                        model,
                        toolCall,
                        locale,
                        signal,
                        beforeInference: verifyActor,
                        ...(activity?.inference && { inference: activity.inference }),
                    };
                    const result = reviewer === 'dsh'
                        ? await active.native.review(input)
                        : await (active.worker ??= this.spawnReviewer(reviewer)).review({ ...input, profile: reviewerProfile });
                    if (actorCwd)
                        await withReviewSignal(AbortSignal.any([signal, AbortSignal.timeout(20_000)]), verifyActor);
                    else
                        assertCurrent();
                    return result;
                }
                catch (error) {
                    if (!actorUnavailable &&
                        !signal.aborted &&
                        context.current() &&
                        context.intentCurrent?.() !== false &&
                        error instanceof ApprovalReviewError &&
                        (error.code === 'model-unavailable' ||
                            error.code === 'review-unavailable' ||
                            error.code === 'unverified-review-account' ||
                            error.code === 'unverified-reviewer'))
                        failure = error.code;
                    throw error;
                }
                finally {
                    activity?.finish(failure);
                }
            },
        };
        return respond({ riskReviewer });
    }
    async close() {
        this.configure(undefined, undefined);
        await Promise.allSettled([...this.pending]);
    }
    track(operation) {
        this.pending.add(operation);
        const release = () => this.pending.delete(operation);
        void operation.then(release, release);
        return operation;
    }
}
//# sourceMappingURL=scope.js.map