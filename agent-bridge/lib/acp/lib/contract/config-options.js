/** Shared, dependency-free classification of Agent-owned config options. */
/** Maximum length for opaque ACP option and mode identifiers. */
export const ACP_CONFIG_IDENTIFIER_MAX = 512;
/** Exact, single-line ACP identifiers that can round-trip through the settings form. */
export function isReasoningPreferenceId(value) {
    return (typeof value === 'string' &&
        value.length > 0 &&
        value.length <= ACP_CONFIG_IDENTIFIER_MAX &&
        value.trim() === value &&
        !/[\u0000-\u001f\u007f]/u.test(value));
}
/** The Loader dictionary cannot preserve __proto__ as an own property. */
export function isReasoningModelId(value) {
    return isReasoningPreferenceId(value) && value !== '__proto__';
}
/** Normalize ACP identifiers without changing the original value shown to users. */
export function normalizeAcpConfigOptionKey(value) {
    return value.trim().toLowerCase().replaceAll('-', '_');
}
/** These hints affect presentation only. A vendor category takes precedence over its opaque id. */
export function acpConfigOptionKind(option) {
    if (option.type !== undefined && option.type !== 'select')
        return undefined;
    const category = normalizeAcpConfigOptionKey(option.category ?? '');
    if (category === 'model')
        return 'model';
    const key = category || normalizeAcpConfigOptionKey(option.id);
    if (key === 'mode')
        return 'mode';
    if (key === 'thought_level' || key === 'reasoning_effort')
        return 'reasoning';
    return undefined;
}
/** Find the actual advertised option; writes must retain its exact id and value. */
export function acpSelectOption(options, kind) {
    return options?.find((option) => option.type === 'select' && acpConfigOptionKind(option) === kind);
}
export function isAcpModelOrReasoningOption(option) {
    const kind = acpConfigOptionKind(option);
    return kind === 'model' || kind === 'reasoning';
}
//# sourceMappingURL=config-options.js.map