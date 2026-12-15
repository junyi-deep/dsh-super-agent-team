/** How the adapter handles a remaining human request for a local delegated run. */
export const delegationInteractions = ['members', 'interactive', 'team'];
export const nativeFileToolNames = ['read', 'glob', 'grep', 'write', 'edit', 'apply_patch'];
export function isDelegationInteraction(value) {
    return delegationInteractions.some((mode) => mode === value);
}
export function isNativeFileWorkspace(value) {
    return (typeof value === 'string' &&
        /^(?:[/]|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/iu.test(value) &&
        !/[\u0000-\u001f]/u.test(value));
}
export const delegationInteractionRecord = 'plugin:dsh-acp-adapter/delegation-interaction';
//# sourceMappingURL=delegation.js.map