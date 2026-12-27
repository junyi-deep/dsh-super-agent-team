import { antigravityCompatibility } from "./antigravity.js";
import { claudeCompatibility } from "./claude.js";
import { isCodeBuddyPeer, codebuddySessionOptions } from "./codebuddy.js";
import { isAnonymousCodeBuddyLaunch } from "../contract/codebuddy-profile.js";
import { codexModelProbeOptions } from "./codex.js";
import { devinModelProbeOptions, devinToolDiscoveryInstructions } from "./devin.js";
import { isOpenCodePeer } from "./opencode.js";
export { isClaudeQuestion } from "./claude.js";
export { isOpenCodeQuestion } from "./opencode.js";
export function executableOverrideEnvFor(runtime) {
    if (runtime === 'claude')
        return claudeCompatibility.executableOverrideEnv;
    if (runtime === 'antigravity')
        return antigravityCompatibility.executableOverrideEnv;
    return undefined;
}
export function toolDiscoveryInstructions(runtime) {
    return runtime === 'devin'
        ? devinToolDiscoveryInstructions
        : 'Use supported discovery operations to fetch the needed definitions, including entries missing from a truncated catalog.';
}
export function modelProbeOptions(runtime, profile) {
    if (runtime === 'devin')
        return devinModelProbeOptions;
    if (runtime === 'codex')
        return codexModelProbeOptions;
    if ((runtime === undefined || runtime === 'codebuddy') && isAnonymousCodeBuddyLaunch(profile))
        return { probeModelConfigOptions: 'if-anonymous', probeModelConfigConcurrency: 1 };
    return {
        probeModelConfigOptions: runtime === 'antigravity' && antigravityCompatibility.probeModelConfigOptions,
        probeModelConfigConcurrency: 1,
    };
}
/** These are observed protocol identities, not catalog names or profile ids. */
export function hasModelSpecificConfiguration(agentName) {
    return isCodeBuddyPeer(agentName);
}
/** Named peers report their model on creation and restoration. Only verified launches qualify anonymously. */
function switchablePeer(agentName, profile) {
    if (isOpenCodePeer(agentName))
        return 'opencode';
    if (agentName === undefined ? isAnonymousCodeBuddyLaunch(profile) : isCodeBuddyPeer(agentName))
        return 'codebuddy';
    return undefined;
}
export function supportsAgentManagedModels(agentName, profile) {
    return switchablePeer(agentName, profile) !== undefined;
}
/** An anonymous CodeBuddy handshake can become named across versions; it cannot become OpenCode. */
export function sameSwitchableAgent(saved, live, profile) {
    const previous = switchablePeer(saved, profile);
    return previous !== undefined && previous === switchablePeer(live, profile);
}
export function sessionCompatibilityOptions(runtime, profile) {
    return {
        enableClaudeDraftSubagents: runtime === 'claude' && claudeCompatibility.enableDraftSubagents,
        ...codebuddySessionOptions(runtime, profile),
    };
}
//# sourceMappingURL=compatibility.js.map