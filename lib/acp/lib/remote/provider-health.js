import { acpModelSelection } from "../contract/model-selection.js";
import { acpCapabilityMatrix } from "../domain/policy/capability-matrix.js";
import { acpVersionCompatibility } from "../domain/session/agent-config.js";
import { publicAcpErrorMessage } from "../protocol/v1/errors.js";
// ---------- SDK → contract 收窄映射（数据最小化； strict boundary 前提） ----------
/**
 * 把 initialize 响应的 `AgentCapabilities` 实际值归一化为展示事实；
 * 未握手/未广告（undefined/null）归 null（UI 显示「未知」，绝不编造）。
 */
function capabilityFactsOf(caps) {
    if (caps === undefined || caps === null)
        return null;
    return {
        loadSession: caps.loadSession === true,
        sessionList: caps.sessionCapabilities?.list != null,
        sessionClose: caps.sessionCapabilities?.close != null,
        sessionDelete: caps.sessionCapabilities?.delete != null,
        promptImage: caps.promptCapabilities?.image === true,
        promptAudio: caps.promptCapabilities?.audio === true,
        promptEmbeddedContext: caps.promptCapabilities?.embeddedContext === true,
        mcpHttp: caps.mcpCapabilities?.http === true,
        mcpSse: caps.mcpCapabilities?.sse === true,
    };
}
/** AuthMethod → 收窄三键（每个变体都有 id/name/description；vars/args/env/_meta 不过线）。 */
function contractAuthMethodOf(method) {
    return {
        id: method.id,
        name: method.name,
        ...(method.description === undefined ? {} : { description: method.description }),
    };
}
/** cleanup 三态词表收窄（结构面按 string 进；词表外值诚实归 null，不猜测）。 */
function contractCleanupOf(cleanup) {
    if (cleanup === undefined)
        return null;
    const steps = ['done', 'not-advertised', 'failed'];
    const close = steps.find((step) => step === cleanup.close);
    const del = steps.find((step) => step === cleanup.delete);
    if (close === undefined || del === undefined)
        return null;
    return { close, delete: del, message: cleanup.message ?? null };
}
// A peer may be granted the health endpoint independently of Host settings.
export function sharedProviderStatus(row) {
    const probe = row.probe;
    return {
        id: row.id,
        name: row.name,
        command: '',
        args: [],
        loginHint: null,
        executable: row.executable,
        version: null,
        state: row.state,
        ...(row.checking && { checking: true }),
        ...(row.unavailableReason && { unavailableReason: row.unavailableReason }),
        probe: probe.status === 'ok'
            ? { ...probe, authMethods: null, agentInfo: null, cleanup: null }
            : probe.status === 'error'
                ? { ...probe, message: 'Agent check failed.' }
                : probe,
    };
}
export function probeRow(snapshot, referenceVersion, imageInputAvailable) {
    if (snapshot === undefined)
        return { status: 'never', at: null };
    const { result, at } = snapshot;
    if (result.kind === 'ok') {
        const capabilities = capabilityFactsOf(result.agentCapabilities);
        return {
            status: 'ok',
            at,
            modelCount: result.models.filter((model) => acpModelSelection(model.id).kind === 'declared-model').length,
            authMethods: result.authMethods === undefined ? null : result.authMethods.map(contractAuthMethodOf),
            agentInfo: result.agentInfo == null ? null : { name: result.agentInfo.name, version: result.agentInfo.version },
            capabilities,
            cleanup: contractCleanupOf(result.cleanup),
            capabilityHash: result.capabilityHash ?? null,
            // readiness：协议版本 / 兼容状态（兼容状态由 agent-config.ts
            // 纯函数派生，比对握手 agentInfo.version 与 registry 快照版本参考）
            protocolVersion: result.protocolVersion ?? null,
            versionCompatibility: acpVersionCompatibility(referenceVersion, result.agentInfo?.version),
            // 端到端能力矩阵（广告 × adapter path；纯函数
            // 直通，形状与 contract `AcpCapabilityMatrixRow` 结构一致，无映射）
            matrix: acpCapabilityMatrix(capabilities, {
                imageInput: imageInputAvailable,
            }),
        };
    }
    return {
        status: 'error',
        at,
        failureKind: result.failureKind,
        message: publicAcpErrorMessage(result.error.message),
        phase: result.probePhase ?? null,
    };
}
//# sourceMappingURL=provider-health.js.map