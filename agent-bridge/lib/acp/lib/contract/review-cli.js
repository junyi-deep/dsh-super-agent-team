import { effectiveRuntimeOf } from "./agent-config.js";
import { matchesAgentPeer } from "./agent-peer.js";
import { approvalReviewAgent } from "./approval-review.js";
import { isClaudeReviewModel, isLocalClaudeReviewProfile } from "./claude-review.js";
import { supportsCodeBuddyReview, isCodeBuddyReviewModel, isLocalCodeBuddyReviewProfile } from "./codebuddy-review.js";
import { isCodexReviewModel, isLocalCodexReviewProfile, supportsIsolatedCodexReview } from "./codex-review.js";
import { isDevinReviewModel } from "./devin-review.js";
import { isOpenCodeReviewModel } from "./opencode-review.js";
/** Reviewer eligibility never changes which business sessions may delegate an approval. */
export function cliReviewer(id, profile) {
    const runtime = effectiveRuntimeOf(id, profile);
    if (runtime === 'claude' && isLocalClaudeReviewProfile(profile))
        return runtime;
    if (runtime === 'codex' && isLocalCodexReviewProfile(profile))
        return runtime;
    if (runtime === 'codebuddy' && isLocalCodeBuddyReviewProfile(profile))
        return runtime;
    return approvalReviewAgent(id, profile);
}
export function matchesReviewer(agent, info) {
    switch (agent) {
        case 'codex':
            return info?.name === '@agentclientprotocol/codex-acp' && supportsIsolatedCodexReview(info.version);
        case 'claude':
            return info?.name === '@agentclientprotocol/claude-agent-acp';
        // CodeBuddy can omit agentInfo. Its separate CLI verifies the actual installation before use.
        case 'codebuddy':
            return info == null || (info.name === 'codebuddy-code' && supportsCodeBuddyReview(info.version));
        default:
            return matchesAgentPeer(agent, info);
    }
}
export const reviewModelValidators = {
    devin: isDevinReviewModel,
    opencode: isOpenCodeReviewModel,
    claude: isClaudeReviewModel,
    codex: isCodexReviewModel,
    codebuddy: isCodeBuddyReviewModel,
};
//# sourceMappingURL=review-cli.js.map