import { acpCanonicalHash16, isPlainObject, stableStringify } from "./sidecar-values.js";
/** Reference the last settled reply without duplicating its content in the sidecar. */
export function continuationSourceKey(owner, binding) {
    if (!binding.committedPromptOrdinal)
        return binding.historyContinuationSource;
    return acpCanonicalHash16([
        owner,
        binding.profileId,
        binding.generation,
        binding.agentSessionId,
        binding.bindingEpoch,
        acpCanonicalHash16(binding.launchFingerprint),
        binding.committedPromptOrdinal,
    ]);
}
export function modeIntentBindingKey(binding) {
    return stableStringify([
        binding.provider,
        binding.agentSessionId,
        binding.generation,
        binding.bindingEpoch,
        binding.launchFingerprint,
    ]);
}
/** A launch edit cannot acknowledge an uncertain dispatch or supersede another recovery decision. */
export function permitsLaunchVerification(state, id, binding, disconnectedDispatchKey, explicitRetry) {
    if (state === undefined)
        return disconnectedDispatchKey === undefined;
    if (state.dshSessionId !== id || state.lastUserAction === 'rebind-blank')
        return false;
    if (disconnectedDispatchKey !== undefined)
        return ((hasReconnectableDispatch(state) ||
            (explicitRetry === 'retry-original' &&
                state.kind === 'outcome-unknown' &&
                state.cause === 'dispatch-unconfirmed')) &&
            state.disconnectedDispatchKey === disconnectedDispatchKey &&
            state.provider === binding.provider &&
            state.acpSessionId === binding.agentSessionId &&
            state.generation === binding.generation);
    if (state.disconnectedDispatchKey)
        return false;
    if (state.kind !== 'healthy' &&
        !(state.kind === 'reconnect-required' && state.cause === 'load-failed') &&
        !(state.kind === 'reconciliation-required' && state.cause === 'profile-changed'))
        return false;
    return ((state.acpSessionId === undefined || state.acpSessionId === binding.agentSessionId) &&
        (state.provider === undefined || state.provider === binding.provider) &&
        (state.generation === undefined || state.generation === binding.generation));
}
export function hasReconnectableDispatch(state) {
    return Boolean(state?.disconnectedDispatchKey &&
        ((state.kind === 'outcome-unknown' &&
            (state.cause === 'transport-disconnected' ||
                (state.cause === 'dispatch-unconfirmed' && state.lastUserAction === 'retry-original'))) ||
            (state.kind === 'reconnect-required' && state.cause === 'load-failed')));
}
export function toRecoveryState(raw) {
    if (!isPlainObject(raw) || typeof raw.dshSessionId !== 'string' || raw.dshSessionId.length === 0)
        return undefined;
    const kinds = [
        'healthy',
        'reconnect-required',
        'outcome-unknown',
        'reconciliation-required',
        'session-lost',
        'local-history-damaged',
        'resumed-unverified',
    ];
    if (typeof raw.kind !== 'string' || !kinds.includes(raw.kind))
        return undefined;
    if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt))
        return undefined;
    const im = raw.imDisconnect;
    if (im !== undefined &&
        (!isPlainObject(im) ||
            typeof im.scope !== 'string' ||
            !/^[a-f0-9]{64}$/.test(im.scope) ||
            !Number.isSafeInteger(im.seq) ||
            Number(im.seq) < 1 ||
            !Number.isSafeInteger(im.at) ||
            Number(im.at) < 1))
        return undefined;
    for (const key of [
        'cause',
        'detail',
        'provider',
        'acpSessionId',
        'interruptedTurnId',
        'disconnectedDispatchKey',
        'targetCwd',
    ]) {
        if (key in raw && raw[key] !== undefined && typeof raw[key] !== 'string')
            return undefined;
    }
    if ('generation' in raw &&
        raw.generation !== undefined &&
        (!Number.isInteger(raw.generation) || raw.generation < 0))
        return undefined;
    for (const key of ['lastAttemptAt']) {
        if (key in raw && raw[key] !== undefined && (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])))
            return undefined;
    }
    if ('lastUserAction' in raw &&
        raw.lastUserAction !== undefined &&
        (typeof raw.lastUserAction !== 'string' || raw.lastUserAction.length > 256))
        return undefined;
    return raw;
}
/**
 * binding data 的 全字段语义校验 + 窄化（门槛见模块注释「binding 语义
 * 门槛」）；任何字段违例 → `undefined`（该记录按不可用 binding 处理）。
 */
export function toBindingRecord(time, raw) {
    if (!isPlainObject(raw))
        return undefined;
    const { provider, agentSessionId, profileId, canonicalCwd, launchFingerprint, agent, protocolVersion, capabilityHash, configHash, generation, bindingEpoch, committedPromptOrdinal, historyBaseSeq, establishedAt, dshCommittedSeq, } = raw;
    if (typeof provider !== 'string' || provider.length === 0)
        return undefined;
    if (typeof agentSessionId !== 'string' || agentSessionId.length === 0)
        return undefined;
    if (typeof profileId !== 'string' || profileId.length === 0)
        return undefined;
    if (typeof canonicalCwd !== 'string' || canonicalCwd.length === 0)
        return undefined;
    if (!isPlainObject(launchFingerprint))
        return undefined;
    if (launchFingerprint.profileInstance !== undefined &&
        (typeof launchFingerprint.profileInstance !== 'string' ||
            !/^[\da-f-]{36}$/i.test(launchFingerprint.profileInstance)))
        return undefined;
    if (typeof launchFingerprint.command !== 'string' || launchFingerprint.command.length === 0)
        return undefined;
    if (!Array.isArray(launchFingerprint.args) || !launchFingerprint.args.every((arg) => typeof arg === 'string'))
        return undefined;
    if (!Array.isArray(launchFingerprint.envKeys) || !launchFingerprint.envKeys.every((key) => typeof key === 'string'))
        return undefined;
    if (launchFingerprint.explicitEnv !== undefined) {
        if (!Array.isArray(launchFingerprint.explicitEnv))
            return undefined;
        for (const entry of launchFingerprint.explicitEnv) {
            if (!isPlainObject(entry) || typeof entry.key !== 'string' || !/^[0-9a-f]{16}$/.test(String(entry.hash16)))
                return undefined;
        }
    }
    // 指纹分量：optional——缺席（旧版本 binding）不判 outdated（由指纹哈希
    // 预检以 'profile-changed' 阻断）；在场时只做形态校验。
    const fpNullableStrings = ['profileId', 'descriptorId', 'adapterVersion', 'wrappedCliVersion'];
    for (const key of fpNullableStrings) {
        const value = launchFingerprint[key];
        if (value !== undefined && value !== null && typeof value !== 'string')
            return undefined;
    }
    if (launchFingerprint.envRefs !== undefined && launchFingerprint.envRefs !== null) {
        if (!Array.isArray(launchFingerprint.envRefs))
            return undefined;
        for (const ref of launchFingerprint.envRefs) {
            if (!isPlainObject(ref) || typeof ref.key !== 'string' || typeof ref.present !== 'boolean')
                return undefined;
        }
    }
    if (launchFingerprint.executableOverride !== undefined && launchFingerprint.executableOverride !== null) {
        const override = launchFingerprint.executableOverride;
        if (!isPlainObject(override) || typeof override.name !== 'string' || typeof override.present !== 'boolean')
            return undefined;
    }
    if (launchFingerprint.nativeStateEnv !== undefined && launchFingerprint.nativeStateEnv !== null) {
        if (!Array.isArray(launchFingerprint.nativeStateEnv))
            return undefined;
        for (const entry of launchFingerprint.nativeStateEnv) {
            if (!isPlainObject(entry) || typeof entry.key !== 'string' || typeof entry.present !== 'boolean')
                return undefined;
            if (entry.hash16 !== undefined && (typeof entry.hash16 !== 'string' || !/^[0-9a-f]{16}$/.test(entry.hash16)))
                return undefined;
            if (!entry.present && entry.hash16 !== undefined)
                return undefined;
        }
    }
    if (launchFingerprint.mcpFingerprint !== undefined &&
        launchFingerprint.mcpFingerprint !== null &&
        (typeof launchFingerprint.mcpFingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(launchFingerprint.mcpFingerprint)))
        return undefined;
    if (!isPlainObject(agent))
        return undefined;
    if (agent.name !== undefined && typeof agent.name !== 'string')
        return undefined;
    if (agent.version !== undefined && typeof agent.version !== 'string')
        return undefined;
    if (typeof protocolVersion !== 'number' || !Number.isFinite(protocolVersion))
        return undefined;
    if (typeof capabilityHash !== 'string' || capabilityHash.length === 0)
        return undefined;
    if (typeof configHash !== 'string' || configHash.length === 0)
        return undefined;
    if (typeof generation !== 'number' || !Number.isInteger(generation) || generation < 1)
        return undefined;
    if (typeof bindingEpoch !== 'number' || !Number.isInteger(bindingEpoch) || bindingEpoch < 1)
        return undefined;
    if (typeof committedPromptOrdinal !== 'number' ||
        !Number.isInteger(committedPromptOrdinal) ||
        committedPromptOrdinal < 0)
        return undefined;
    if (typeof historyBaseSeq !== 'number' || !Number.isInteger(historyBaseSeq) || historyBaseSeq < 0)
        return undefined;
    if (typeof establishedAt !== 'number' || !Number.isFinite(establishedAt))
        return undefined;
    if (typeof dshCommittedSeq !== 'number' || !Number.isInteger(dshCommittedSeq) || dshCommittedSeq < 0)
        return undefined;
    if (raw.workspaceId !== undefined && raw.workspaceId !== null && typeof raw.workspaceId !== 'string')
        return undefined;
    if (raw.executionHost !== undefined && raw.executionHost !== 'local' && raw.executionHost !== 'unidentified')
        return undefined;
    const historyControl = raw.historyControlKey;
    if (historyControl !== undefined && (typeof historyControl !== 'string' || !/^[0-9a-f]{16}$/.test(historyControl)))
        return undefined;
    const historySource = raw.historyContinuationSource;
    if (historySource !== undefined && (typeof historySource !== 'string' || !/^[0-9a-f]{16}$/.test(historySource)))
        return undefined;
    return {
        ...(raw.workspaceId !== undefined && { workspaceId: raw.workspaceId }),
        ...(raw.executionHost !== undefined && { executionHost: raw.executionHost }),
        ...(historySource !== undefined && { historyContinuationSource: historySource }),
        ...(historyControl !== undefined && { historyControlKey: historyControl }),
        time,
        provider,
        agentSessionId,
        profileId,
        canonicalCwd,
        launchFingerprint: launchFingerprint,
        agent: agent,
        protocolVersion,
        capabilityHash,
        configHash,
        generation,
        bindingEpoch,
        committedPromptOrdinal,
        historyBaseSeq,
        establishedAt,
        dshCommittedSeq,
    };
}
//# sourceMappingURL=binding-records.js.map