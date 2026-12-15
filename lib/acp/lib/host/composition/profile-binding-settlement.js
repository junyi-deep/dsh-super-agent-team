import { SessionId } from '@deepseek-ai/dsh-session/types';
import { isDeepStrictEqual } from 'node:util';
import { acpOptionsSnapshotOf } from "../../persistence/options-snapshot.js";
export function directoryForkSettlementKey(agentSessionId, generation) {
    return JSON.stringify(['directory-fork', agentSessionId, generation]);
}
/** Persist a confirmed remote result against the exact binding it advanced. */
export function profileBindingSettlement(sidecar, ledger, advanceBinding) {
    async function refreshBindingHead(sessionId, session, settlementTarget) {
        if (sidecar === undefined) {
            if (settlementTarget !== undefined)
                throw new Error('ACP sidecar is unavailable for terminal binding commit');
            return undefined;
        }
        if (session === undefined && settlementTarget === undefined)
            return undefined;
        const current = await sidecar.readLatestBinding(SessionId(sessionId));
        if (current?.status !== 'ok') {
            if (settlementTarget !== undefined)
                throw new Error('ACP binding disappeared before terminal settlement');
            return undefined;
        }
        if (settlementTarget !== undefined) {
            const binding = current.binding;
            const identityMatches = binding.profileId === settlementTarget.profileId &&
                binding.agentSessionId === settlementTarget.agentSessionId &&
                binding.generation === settlementTarget.generation &&
                (binding.bindingEpoch ?? binding.generation) === settlementTarget.bindingEpoch;
            if (!identityMatches)
                throw new Error('ACP binding identity changed before terminal settlement');
            const ordinal = binding.committedPromptOrdinal ?? 0;
            if (ordinal === settlementTarget.targetPromptOrdinal) {
                if (binding.dshCommittedSeq < settlementTarget.dshCommittedSeq) {
                    const repaired = {
                        ...binding,
                        dshCommittedSeq: settlementTarget.dshCommittedSeq,
                    };
                    await sidecar.append(SessionId(sessionId), { kind: 'binding', data: repaired });
                    return repaired;
                }
                return binding;
            }
            if (ordinal !== settlementTarget.basePromptOrdinal)
                throw new Error('ACP binding prompt ordinal advanced while terminal settlement was pending');
            const next = {
                ...binding,
                dshCommittedSeq: Math.max(binding.dshCommittedSeq, settlementTarget.dshCommittedSeq),
                committedPromptOrdinal: settlementTarget.targetPromptOrdinal,
            };
            await sidecar.append(SessionId(sessionId), { kind: 'binding', data: next });
            return next;
        }
        const head = Math.max((session?.seq ?? 0) - 1, current.binding.dshCommittedSeq);
        const next = {
            ...current.binding,
            dshCommittedSeq: Math.max(head, current.binding.dshCommittedSeq),
            committedPromptOrdinal: (current.binding.committedPromptOrdinal ?? 0) + 1,
        };
        await sidecar.append(SessionId(sessionId), { kind: 'binding', data: next });
        return next;
    }
    async function readBindingSettlementTarget(sessionId) {
        const current = await sidecar?.readLatestBinding(SessionId(sessionId));
        if (current?.status !== 'ok')
            return undefined;
        const binding = current.binding;
        const basePromptOrdinal = binding.committedPromptOrdinal ?? 0;
        return {
            profileId: binding.profileId,
            agentSessionId: binding.agentSessionId,
            generation: binding.generation,
            bindingEpoch: binding.bindingEpoch ?? binding.generation,
            basePromptOrdinal,
            targetPromptOrdinal: basePromptOrdinal + 1,
            baseDshCommittedSeq: binding.dshCommittedSeq,
        };
    }
    const sink = {
        commitDirectoryFork: async (sessionId, parent, replacement, model) => {
            if (sidecar === undefined)
                throw new Error('ACP sidecar is unavailable for directory fork persistence');
            try {
                await sidecar.commitDirectoryFork(SessionId(sessionId), parent, replacement, model);
            }
            catch (error) {
                // An acknowledged local write can fail on its return path. Accept only the
                // complete child generation and its matching healthy record; a parent intent is still pending.
                const current = await sidecar.readLatestBinding(SessionId(sessionId));
                const recovery = await sidecar.readRecoveryState(SessionId(sessionId));
                if (current?.status !== 'ok' ||
                    !isDeepStrictEqual({ ...current.binding, time: 0 }, { ...replacement, time: 0 }) ||
                    recovery?.kind !== 'healthy' ||
                    recovery.provider !== replacement.provider ||
                    recovery.acpSessionId !== replacement.agentSessionId ||
                    recovery.generation !== replacement.generation)
                    throw error;
            }
            advanceBinding(sessionId, parent, replacement);
        },
        settleDispatch: (sessionId, key) => ledger.settle(sessionId, key),
        clearUndispatchedDispatch: async (sessionId, key) => {
            if (sidecar === undefined)
                throw new Error('ACP sidecar is unavailable for undispatched input settlement');
            try {
                await sidecar.clearDispatch(SessionId(sessionId), key);
            }
            catch (error) {
                if ((await ledger.read(sessionId, key)) !== undefined)
                    throw error;
            }
            if ((await ledger.read(sessionId, key)) !== undefined)
                throw new Error('ACP undispatched input guard was not cleared');
        },
        readDispatch: (sessionId, key) => ledger.read(sessionId, key),
        writeRuntimeSnapshot: async (sessionId, snapshot) => {
            if (sidecar === undefined)
                throw new Error('ACP sidecar is unavailable for terminal snapshot persistence');
            await sidecar.writeOptionSnapshot(SessionId(sessionId), snapshot);
        },
        refreshBindingHead,
    };
    return { ...sink, readBindingSettlementTarget };
}
export function runtimeControlsSnapshot(runtime, generation) {
    return acpOptionsSnapshotOf(runtime.configOptions, runtime.currentModeId, generation, Date.now(), {
        contextUsage: runtime.contextUsage === undefined ? null : runtime.contextUsage,
        modes: runtime.modes === undefined
            ? null
            : {
                currentModeId: runtime.modes.currentModeId,
                availableModes: runtime.modes.availableModes.map((mode) => ({
                    id: mode.id,
                    name: mode.name,
                    ...(mode.description === undefined ? {} : { description: mode.description }),
                })),
            },
    });
}
/** Each completed remote turn owns one retriable set of local writes. */
export function terminalBindingSettlement({ sessionKey, dispatchKey, session, bindingSettlementTarget, runtime, captureSnapshot, consumeFirstTurn, schedule, log, }) {
    let localSettlementTask;
    let committedBindingAfterSettle;
    const settleKnownRemoteTerminal = () => {
        if (localSettlementTask === undefined) {
            const dshCommittedSeq = Math.max(Math.max((session?.seq ?? 0) - 1, 0), bindingSettlementTarget?.baseDshCommittedSeq ?? 0);
            const bindingCommit = bindingSettlementTarget === undefined ? undefined : { ...bindingSettlementTarget, dshCommittedSeq };
            let feedbackFlushed = false;
            let ledgerSettled = false;
            let runtimeSnapshotPersisted = false;
            let bindingHeadRefreshed = bindingCommit === undefined;
            let runtimeSnapshotCaptureFailed = false;
            let runtimeSnapshot;
            try {
                runtimeSnapshot = captureSnapshot();
            }
            catch {
                runtimeSnapshotCaptureFailed = true;
                log?.('ACP_RUNTIME_SNAPSHOT_PROJECTION_FAILED');
            }
            localSettlementTask = async (sink) => {
                if (!feedbackFlushed) {
                    if (runtime.flushHostFeedback !== undefined)
                        await runtime.flushHostFeedback();
                    else if (runtime.hostSettlementPending === true)
                        throw new Error('ACP runtime retained Host feedback without a local flush operation');
                    feedbackFlushed = true;
                }
                if (!ledgerSettled) {
                    try {
                        await sink.settleDispatch(sessionKey, dispatchKey);
                    }
                    catch (error) {
                        const settled = await sink.readDispatch(sessionKey, dispatchKey);
                        if (settled?.state !== 'settled')
                            throw error;
                    }
                    ledgerSettled = true;
                }
                if (!runtimeSnapshotPersisted) {
                    // Projection-invalid runtime metadata is a presentation failure,
                    // not a failed local write. Preserve the last valid snapshot.
                    if (runtimeSnapshotCaptureFailed)
                        runtimeSnapshotPersisted = true;
                }
                if (!runtimeSnapshotPersisted) {
                    if (runtimeSnapshot === undefined)
                        throw new Error('ACP sidecar is unavailable for terminal snapshot persistence');
                    await sink.writeRuntimeSnapshot(sessionKey, runtimeSnapshot);
                    runtimeSnapshotPersisted = true;
                }
                if (!bindingHeadRefreshed && bindingCommit !== undefined) {
                    committedBindingAfterSettle = await sink.refreshBindingHead(sessionKey, session, bindingCommit);
                    bindingHeadRefreshed = true;
                }
                consumeFirstTurn();
            };
        }
        const task = localSettlementTask;
        if (task === undefined)
            throw new Error('ACP local settlement task was not initialized');
        return schedule(task).then(() => committedBindingAfterSettle);
    };
    return {
        settle: settleKnownRemoteTerminal,
        started: () => localSettlementTask !== undefined,
        committed: () => committedBindingAfterSettle,
    };
}
//# sourceMappingURL=profile-binding-settlement.js.map