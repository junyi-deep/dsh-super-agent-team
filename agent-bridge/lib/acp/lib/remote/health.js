import { acpRemoteFailure, badRequest } from "./errors.js";
import { probeRow, sharedProviderStatus } from "./provider-health.js";
import { acpRouteId, ACP_AGENT_ID_PATTERN, retiredAgentReason } from "../domain/session/agent-config.js";
import { isDevinReviewModel } from "../contract/devin-review.js";
import { isOpenCodeReviewModel } from "../contract/opencode-review.js";
import { approvalReviewAgent } from "../contract/approval-review.js";
import { matchesAgentPeer } from "../contract/agent-peer.js";
import { acpModelSelection } from "../contract/model-selection.js";
import { profileLaunchIdentityHash } from "../domain/session/launch-fingerprint.js";
import { acpProbeConfigKey, catalogIdOf } from "../domain/session/agent-config.js";
import { registryVersionOf } from "../domain/session/registry-versions.js";
import { deriveAcpAgentState } from "../domain/session/agent-state.js";
export class AgentHealth {
    resolved;
    healthLifetime = new AbortController();
    versionQueries = new Set();
    constructor(resolved) {
        this.resolved = resolved;
    }
    async close() {
        this.healthLifetime.abort();
        await Promise.allSettled(this.versionQueries);
    }
    async readExecutableVersion(command, searchEnv, signal) {
        const query = this.resolved.queryVersion(command, searchEnv, signal);
        this.versionQueries.add(query);
        try {
            return await query;
        }
        finally {
            this.versionQueries.delete(query);
        }
    }
    /**
     * 全部 provider 的健康行（executable/version/probe 快照收窄透传 + 五态
     * `state`）+ 沙箱/指标/活体会话连续性事实。`request.recheck === true` 时重探：
     * `agentId` 在场只检查并返回该 provider，缺席检查并返回全部。这样卡片操作
     * 不会为无关 Agent 运行 executable/version/protocol probe；缺省只读缓存视图
     * （面板打开不 spawn probe）。
     */
    async health(access, principal, request) {
        const signal = this.healthLifetime.signal;
        signal.throwIfAborted();
        const allEntries = [...this.resolved.registry.agents().entries()].sort(([left], [right]) => left.localeCompare(right));
        // 五态派生的宿主结构门输入（每行共享同一事实；deps 缺省恒 true）
        const hostCompatible = this.resolved.hostCompatible();
        const recheck = request?.recheck === true;
        const authorizeRecheck = () => {
            if (recheck && !access.canManageSettings(principal))
                throw acpRemoteFailure('user-rejected', 'Host settings access is required to recheck an Agent.');
        };
        authorizeRecheck();
        const targetAgentId = request?.agentId;
        if (request?.afterSave && (!recheck || targetAgentId === undefined))
            throw badRequest('dsh-acp: afterSave requires a targeted Agent check');
        if (targetAgentId !== undefined) {
            if (!recheck)
                throw badRequest('dsh-acp: health agentId requires recheck=true');
            if (!ACP_AGENT_ID_PATTERN.test(targetAgentId)) {
                throw badRequest(`dsh-acp: invalid health agent id ${JSON.stringify(targetAgentId)}`);
            }
            if (!allEntries.some(([id]) => id === targetAgentId)) {
                throw badRequest(`dsh-acp: unknown ACP agent ${JSON.stringify(targetAgentId)}`);
            }
        }
        const entries = targetAgentId === undefined ? allEntries : allEntries.filter(([id]) => id === targetAgentId);
        const providers = await Promise.all(entries.map(async ([id, config]) => {
            if (retiredAgentReason(id, config) !== undefined) {
                return {
                    id,
                    name: config.name,
                    command: config.command,
                    args: [...config.args],
                    loginHint: null,
                    executable: false,
                    version: null,
                    probe: { status: 'never', at: null },
                    state: 'unavailable',
                    unavailableReason: 'agent-retired',
                };
            }
            // The model picker and Settings health must address the same
            // registered profile adapter. A detached top-level stub would create
            // a second cache and can report a different readiness result.
            const probeCache = this.resolved.registry.probeCacheFor(id);
            if (probeCache === undefined) {
                return {
                    id,
                    name: config.name,
                    command: config.command,
                    args: [...config.args],
                    loginHint: config.loginHint ?? null,
                    executable: false,
                    version: null,
                    probe: { status: 'never', at: null },
                    state: deriveAcpAgentState(hostCompatible, undefined),
                };
            }
            if (recheck) {
                const routeId = acpRouteId(id);
                // A saved configuration and the model picker share the same keyed discovery.
                // A manual re-check also retries a still-fresh authentication failure.
                if (!request?.afterSave)
                    probeCache.invalidateProbe(routeId);
                await probeCache.listModels(routeId).catch(() => undefined);
                signal.throwIfAborted();
                authorizeRecheck();
            }
            // Opening Settings is a read-only cache view: resolving PATH is
            // side-effect free, while `--version` is a subprocess and therefore
            // belongs exclusively to an explicit recheck. Never make a panel
            // mount spawn an ACP process (or a version helper).
            const searchEnv = Object.fromEntries(Object.entries(config.env).filter(([name]) => /^(?:PATH|PATHEXT)$/i.test(name)));
            const executable = await this.resolved.checkExecutable(config.command, searchEnv, signal);
            signal.throwIfAborted();
            authorizeRecheck();
            // Read progress and outcome together after the asynchronous PATH lookup.
            // Keep the last settled result across TTL expiry, but never across launch keys.
            const route = acpRouteId(id);
            const key = acpProbeConfigKey(config);
            const snapshot = probeCache.probeSnapshot(route);
            const matchingSnapshot = snapshot?.key === key ? snapshot : undefined;
            const checking = probeCache.probeInFlight?.(route, key);
            const result = matchingSnapshot?.result;
            const cachedAgentVersion = result?.kind === 'ok' ? result.agentInfo?.version?.trim() || null : null;
            const version = cachedAgentVersion ??
                (recheck && executable ? await this.readExecutableVersion(config.command, searchEnv, signal) : null);
            // Readiness is the last completed outcome for this exact configuration.
            // Runtime consumers independently re-probe after their bounded TTL.
            // 版本参考共用同一绑定事实：runtime 绑定 → catalogIdOf → 快照
            // version；普通 profile 按 agent id 直查。
            const referenceVersion = registryVersionOf(catalogIdOf(id, config));
            const candidate = approvalReviewAgent(id, config);
            const reviewModels = candidate &&
                this.resolved.localAiReview &&
                hostCompatible &&
                executable &&
                result?.kind === 'ok' &&
                matchesAgentPeer(candidate, result.agentInfo)
                ? result.models.flatMap((model) => {
                    const selected = acpModelSelection(model.id);
                    const validModel = candidate === 'devin' ? isDevinReviewModel : isOpenCodeReviewModel;
                    return selected.kind === 'declared-model' && validModel(selected.value)
                        ? [{ id: selected.value, name: model.name || selected.value }]
                        : [];
                })
                : undefined;
            return {
                id,
                name: config.name,
                command: config.command,
                args: [...config.args],
                loginHint: config.loginHint ?? null,
                executable,
                version,
                ...(checking && { checking: true }),
                probe: probeRow(matchingSnapshot, referenceVersion, this.resolved.imageInputAvailable),
                ...(reviewModels?.length ? { reviewIdentity: profileLaunchIdentityHash(id, config) } : {}),
                ...(reviewModels && candidate === 'devin' ? { devinReviewModels: reviewModels } : {}),
                ...(reviewModels && candidate === 'opencode' ? { openCodeReviewModels: reviewModels } : {}),
                state: deriveAcpAgentState(hostCompatible, matchingSnapshot?.result),
            };
        }));
        signal.throwIfAborted();
        authorizeRecheck();
        if (recheck)
            this.resolved.registry.modelsChanged?.(entries.map(([id]) => id));
        const liveSessions = this.resolved.listLiveSessions === null
            ? null
            : this.resolved
                .listLiveSessions()
                .filter((entry) => access.callerCanReadSession(entry.sessionId))
                .map((entry) => ({ sessionId: entry.sessionId, continuity: entry.continuity }));
        const hostVersion = this.resolved.hostVersion();
        return {
            providers: access.canManageSettings(principal) ? providers : providers.map(sharedProviderStatus),
            liveSessions,
            ...(this.resolved.localAiReview ? {} : { localReviewUnavailable: true }),
            ...(hostVersion === undefined
                ? {}
                : { hostVersion: { required: hostVersion.required, running: hostVersion.running } }),
        };
    }
}
//# sourceMappingURL=health.js.map