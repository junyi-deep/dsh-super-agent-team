import { effectiveRuntimeOf, retiredAgentReason } from "./agent-config.js";
import { isNativeFileWorkspace } from "./delegation.js";
import { isLocalOpenCodeReviewProfile } from "./opencode-review.js";
export function isOpenCodeProjectToolName(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
}
export function isOpenCodeProjectTool(value) {
    return (typeof value === 'object' &&
        value !== null &&
        'directory' in value &&
        'tool' in value &&
        isNativeFileWorkspace(value.directory) &&
        isOpenCodeProjectToolName(value.tool));
}
/** Recognize a direct executable, independent of a profile's ID or catalog label. */
export function supportsOpenCodeProjectTools(id, profile, includeNpmShim = true) {
    return (!retiredAgentReason(id, profile) &&
        effectiveRuntimeOf(id, profile) === undefined &&
        (!/[\\/]/u.test(profile.command) || isNativeFileWorkspace(profile.command)) &&
        isLocalOpenCodeReviewProfile(profile, includeNpmShim));
}
//# sourceMappingURL=opencode-project-tools.js.map