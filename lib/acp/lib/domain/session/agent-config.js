/**
 * Shared ACP profile data: settings shape, `acp-<id>` routes, runtime binding rules and probe cache keys. Profile shapes and binding rules are
 * re-exported from the browser-safe contract. No host composition dependency.
 * @module @zaimokuza/dsh-acp-adapter/domain/session/agent-config
 */
export * from "../../contract/agent-config.js";
/**
 * 版本兼容状态派生（readiness 的纯函数核心；remote 层 probeRow 消费）：
 * 无版本参考（普通 profile，或快照无该 agent 的 version 事实）或对端握手
 * 未给出版本 → null / 'unknown'（无从判定，诚实空缺）；否则握手
 * `agentInfo.version`（trim 后）与 registry 参考版本精确比对：等 →
 * 'current'，不等 → 'different'。
 */
export function acpVersionCompatibility(referenceVersion, agentVersion) {
    if (referenceVersion === undefined || referenceVersion === null || referenceVersion === '')
        return null;
    if (agentVersion === undefined || agentVersion === null)
        return null;
    return agentVersion.trim() === referenceVersion ? 'current' : 'different';
}
/**
 * probe 缓存 TTL（固定策略）：成功条目 10 分钟、失败条目 30 秒
 * （负缓存短窗口——外部条件修复后无需等很久或重启；「重新检查」
 * （invalidateProbe）随时绕过 TTL）。
 */
export const ACP_PROBE_CACHE_OK_TTL_MS = 10 * 60_000;
export const ACP_PROBE_CACHE_ERROR_TTL_MS = 30_000;
/**
 * probe 缓存新鲜度判定（全仓唯一落点）：key 与当前配置的
 * {@link acpProbeConfigKey} 相等 **且** 未过期（按成功/失败取对应 TTL）。
 * llm-stub 的 listModels 命中过期条目按 miss 重 probe。设置页的最后一次
 * 明确检查状态不消费这个 TTL；它只在配置 key 改变时失效。
 * 结构参数化（只要 key/at/result.kind 三键），llm-stub 缓存条目与 remote 的
 * 结构面快照都直接适配。
 */
export function acpProbeFresh(entry, key, now) {
    if (entry.key !== key)
        return false;
    const ttl = entry.result.kind === 'ok' ? ACP_PROBE_CACHE_OK_TTL_MS : ACP_PROBE_CACHE_ERROR_TTL_MS;
    return now - entry.at < ttl;
}
//# sourceMappingURL=agent-config.js.map