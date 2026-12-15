import { ACP_CONFIG_IDENTIFIER_MAX, acpSelectOption } from "./config-options.js";
const ROUTE_PREFIX = 'dsh-acp:';
const DECLARED_PREFIX = `${ROUTE_PREFIX}model:`;
/** An escaped route includes adapter framing around an otherwise bounded Agent value. */
export const ACP_MODEL_ROUTE_MAX = ACP_CONFIG_IDENTIFIER_MAX + DECLARED_PREFIX.length;
/** Host routing identity for using the Agent's current configuration, never an ACP model value. */
export const ACP_CURRENT_CONFIG_MODEL_ID = `${ROUTE_PREFIX}current-config`;
/** Legacy routing identity retained for existing conversations and saved defaults. */
export const ACP_AGENT_MANAGED_MODEL_ID = `${ROUTE_PREFIX}agent-managed`;
/** A category enhances native model selection; absent or unknown categories remain generic controls. */
export function acpModelConfigOption(options) {
    return acpSelectOption(options, 'model');
}
/** Escape only the adapter's routing namespace, preserving existing ordinary model identities. */
export function acpDeclaredModelRoute(value) {
    return value.startsWith(ROUTE_PREFIX) ? `${DECLARED_PREFIX}${value}` : value;
}
export function isAcpCurrentConfigModel(model) {
    return model === ACP_CURRENT_CONFIG_MODEL_ID;
}
export function isAcpAgentManagedModel(model) {
    return model === ACP_AGENT_MANAGED_MODEL_ID;
}
/** Decode the routing identity once; an Agent value equal to the current-config token stays a real value. */
export function acpModelSelection(model) {
    if (isAcpCurrentConfigModel(model) || isAcpAgentManagedModel(model))
        return { kind: 'current-config' };
    const encoded = model.startsWith(DECLARED_PREFIX) ? model.slice(DECLARED_PREFIX.length) : undefined;
    return {
        kind: 'declared-model',
        value: encoded !== undefined && encoded.startsWith(ROUTE_PREFIX) ? encoded : model,
    };
}
/** Keep protocol identifier bounds intact while admitting the adapter's route framing. */
export function isAcpModelRouteWithinBounds(model) {
    if (model.length === 0 || model.length > ACP_MODEL_ROUTE_MAX)
        return false;
    const selection = acpModelSelection(model);
    return selection.kind === 'current-config' || selection.value.length <= ACP_CONFIG_IDENTIFIER_MAX;
}
//# sourceMappingURL=model-selection.js.map