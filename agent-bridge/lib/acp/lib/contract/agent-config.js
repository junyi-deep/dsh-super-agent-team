/**
 * Settings namespace storing the ACP agent list.
 * 当前设置区段与包名一致。旧 `dsh-acp` settings 由
 * `src/host/composition/legacy-settings.ts` 导入；sidecar 根目录仍使用
 * `src/persistence/sidecar.ts` 中的 `dshHomePath('dsh-acp')`。
 */
export const ACP_SETTINGS_NS = 'dsh-acp-adapter';
/** LLM route id prefix; agent `<id>` routes as `acp-<id>`. */
const ACP_ROUTE_PREFIX = 'acp-';
/**
 * Agent ids double as settings path segments, health-endpoint URL segments,
 * and route id suffixes — kept to the settings-namespace alphabet on purpose.
 */
export const ACP_AGENT_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
/** An executable is passed as a single argv[0]. POSIX and Windows paths can contain spaces and punctuation. */
export function validExecutableCommand(command) {
    if (!command || /[\u0000-\u001f\u007f]/.test(command))
        return false;
    // Rooted POSIX, Windows (drive or UNC), and explicit ./ or ../ paths may be entered from either client OS.
    if (/^(?:[\\/]|[a-zA-Z]:[\\/]|\.{1,2}[\\/])/.test(command))
        return true;
    return !/[\s|&;<>()$`"']/.test(command);
}
/** Derive the LLM route id for one agent id. */
export function acpRouteId(agentId) {
    return `${ACP_ROUTE_PREFIX}${agentId}`;
}
/** Inverse of {@link acpRouteId}; undefined for non-ACP routes and the bare prefix. */
export function acpAgentIdFromRoute(provider) {
    if (!provider.startsWith(ACP_ROUTE_PREFIX))
        return undefined;
    const id = provider.slice(ACP_ROUTE_PREFIX.length);
    return ACP_AGENT_ID_PATTERN.test(id) ? id : undefined;
}
/** Identity of a probe result. Labels, login guidance and environment ordering do not change the launch. */
export function acpProbeConfigKey(config) {
    const envKeys = Object.keys(config.env).sort();
    const envHashes = Object.entries(config.env)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => [key, shortSecretHash(value)]);
    return JSON.stringify({
        command: config.command,
        args: config.args,
        envKeys,
        envHashes,
        runtime: config.runtime ?? null,
    });
}
/** Deterministic short hash for cache identity; never returns the secret itself. */
function shortSecretHash(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}
/** 所有可显式绑定的合法 runtime（settings schema 使用）。 */
export const ACP_AGENT_IDS = ['devin', 'codex', 'claude', 'codebuddy', 'antigravity'];
/** Profile-ID fallback predates explicit runtime bindings and is limited to the original supported IDs. */
const LEGACY_RUNTIME_IDS = ['devin', 'codex', 'claude'];
const RUNTIME_REGISTRY_IDS = {
    devin: 'devin',
    codex: 'codex-acp',
    claude: 'claude-acp',
    codebuddy: 'codebuddy-code',
    antigravity: 'antigravity-acp',
};
/** Explicit binding wins; only the original built-in profile IDs retain legacy fallback. */
export function effectiveRuntimeOf(id, config) {
    if (retiredAgentReason(id, config) !== undefined)
        return undefined;
    return (config?.runtime ??
        (LEGACY_RUNTIME_IDS.includes(id) ? id : undefined));
}
/** Retained settings are never silently rebound to generic ACP or launched. */
export function retiredAgentReason(id, config) {
    return config?.runtime === 'kimi' || (config?.runtime === undefined && id === 'kimi')
        ? 'Kimi support has been removed. This saved configuration and its history are retained; remove the configuration explicitly when no longer needed.'
        : undefined;
}
/** Catalog metadata does not participate in execution identity. */
export function catalogIdOf(id, config) {
    const runtime = effectiveRuntimeOf(id, config);
    return config.catalogId ?? (runtime === undefined ? id : RUNTIME_REGISTRY_IDS[runtime]);
}
/** Used only when creating a catalog preset; never infer runtime from saved catalogId. */
export function runtimeForCatalogId(id) {
    return ACP_AGENT_IDS.find((runtime) => RUNTIME_REGISTRY_IDS[runtime] === id);
}
//# sourceMappingURL=agent-config.js.map