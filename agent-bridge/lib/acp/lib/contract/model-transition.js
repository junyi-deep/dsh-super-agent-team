import { acpModelSelection, isAcpAgentManagedModel, isAcpModelRouteWithinBounds } from "./model-selection.js";
export function supportsAcpSessionControls(preset) {
    return preset === 'standard' || preset === 'cordis' || preset === 'ptc' || preset === 'minimal';
}
/** Only a switchable Agent in a native mode can confirm a named target on the existing session. */
export function isAcpSessionModelSwitch(previous, next, preset, canSwitchSessionModel = false) {
    return (canSwitchSessionModel &&
        supportsAcpSessionControls(preset) &&
        previous != null &&
        previous.provider === next.provider &&
        previous.model !== next.model &&
        isAcpModelRouteWithinBounds(previous.model) &&
        isAcpModelRouteWithinBounds(next.model) &&
        (acpModelSelection(previous.model).kind === 'declared-model' || isAcpAgentManagedModel(previous.model)) &&
        acpModelSelection(next.model).kind === 'declared-model');
}
export function requiresAcpModelSwitchExit(previous, next, ownsProvider, preset, canSwitchSessionModel = false) {
    return (previous != null &&
        previous.provider === next.provider &&
        previous.model !== next.model &&
        ownsProvider(next.provider) &&
        !isAcpSessionModelSwitch(previous, next, preset, canSwitchSessionModel));
}
/** Compare the provider/model pair while leaving same-model reasoning choices independent. */
export function changesModelRoute(previous, target) {
    return previous.provider !== target.provider || previous.model !== target.model;
}
//# sourceMappingURL=model-transition.js.map