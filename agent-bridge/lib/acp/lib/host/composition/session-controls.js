import { LlmError } from '@deepseek-ai/dsh-llm';
import { memberModeError } from "./delegated-member-mode.js";
import { teamModeChoices } from "../../contract/session-modes.js";
import { acpConfigOptionKind, isAcpModelOrReasoningOption } from "../../contract/config-options.js";
import { modeIntentBindingKey } from "../../persistence/sidecar.js";
import { confirmsAgentOption, preselectionUnavailable } from "./first-turn-options.js";
function sameOptionWrite(left, right) {
    return (left.kind === right.kind &&
        left.id === right.id &&
        (left.kind !== 'config' || (right.kind === 'config' && left.value === right.value)));
}
/** One adapter instance owns its writes and transient confirmed user choices. */
export class SessionControls {
    profileId;
    access;
    confirmedModes = new Map();
    writes = new Map();
    retiringOwners = new WeakMap();
    accepting = true;
    constructor(profileId, access) {
        this.profileId = profileId;
        this.access = access;
    }
    /** Retain the identity of an explicit choice only while this owner and live ACP binding still confirm it. */
    confirmedNativeMode(sessionId, runtime, binding, ownMemberChoice) {
        const choice = this.confirmedModes.get(sessionId);
        if (!choice ||
            choice.needsRestore ||
            binding.profileId !== this.profileId ||
            binding.provider !== `acp-${this.profileId}` ||
            choice.bindingKey !== modeIntentBindingKey(binding) ||
            choice.agentSessionId !== binding.agentSessionId ||
            this.access.runtime(sessionId) !== runtime ||
            this.access.owner(runtime) !== choice.owner ||
            this.access.sessionOwner(sessionId) !== choice.owner ||
            !this.admitsOwner(choice.owner))
            return undefined;
        const id = choice.kind === 'legacy' ? choice.id : choice.value;
        const offered = this.nativeModeChoice(sessionId, runtime, id);
        if (!offered?.current ||
            (choice.kind === 'config' && (offered.write.kind !== 'config' || offered.write.id !== choice.id)) ||
            (choice.kind === 'legacy' && offered.write.kind !== 'mode')) {
            if (ownMemberChoice)
                throw preselectionUnavailable();
            return undefined;
        }
        return { id: offered.id, selection: choice };
    }
    nativeModeChoice(sessionId, runtime, id) {
        return teamModeChoices(this.liveAgentSessionSnapshot(sessionId, runtime)).find((candidate) => candidate.id === id);
    }
    /** Narrow session-scoped control/read surface for the additive Agent dock. */
    async agentSessionSnapshot(sessionId) {
        await this.waitForSessionControlWrite(sessionId);
        const snapshot = await this.readAgentSessionSnapshotView(sessionId);
        const controlsWritable = this.admitsOwner(this.access.sessionOwner(sessionId));
        return {
            ...snapshot,
            editable: snapshot.editable && controlsWritable,
            modeWritable: snapshot.modeWritable === true && controlsWritable,
        };
    }
    async readAgentSessionSnapshotView(sessionId) {
        const snapshot = await this.readAgentSessionSnapshot(sessionId);
        const binding = await this.access.storage?.readLatestBinding(sessionId);
        const intent = await this.access.storage?.readModeIntent(sessionId);
        const recovery = await this.access.recovery(sessionId);
        const compatible = binding?.status === 'ok' &&
            binding.binding.provider === `acp-${this.profileId}` &&
            (await this.access.bindingCompatible(binding.binding)) &&
            (recovery === undefined || recovery.kind === 'healthy');
        const pending = compatible && intent?.bindingKey === modeIntentBindingKey(binding.binding) ? intent.modeId : null;
        return {
            ...snapshot,
            ...(binding?.status === 'ok' &&
                binding.binding.provider === `acp-${this.profileId}` &&
                binding.binding.committedPromptOrdinal > 0
                ? { firstPromptCommitted: true }
                : {}),
            modeWritable: compatible &&
                this.access.running?.(sessionId) !== true &&
                (snapshot.freshness === 'stale' || snapshot.editable),
            pendingModeId: pending !== null &&
                !teamModeChoices(snapshot).some((choice) => choice.id === pending && choice.current && snapshot.freshness === 'live')
                ? pending
                : null,
        };
    }
    /** Mode changes for dormant sessions are durable settings; they never create a session or send a prompt. */
    async setTeamMemberMode(sessionId, modeId, { expected, signal, authorize, } = {}) {
        signal?.throwIfAborted();
        if (this.access.storage === undefined)
            throw LlmError.fromFailure({
                message: 'This member mode cannot be changed',
                code: 'ACP_SESSION_OPTIONS_READ_ONLY',
            });
        await this.serializeSessionControlWrite(sessionId, async (owner) => {
            if (expected !== undefined && owner !== expected.owner)
                throw LlmError.fromFailure({
                    message: 'Session owner changed before its mode could be saved',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            const current = await this.readAgentSessionSnapshotView(sessionId);
            const currentChoice = teamModeChoices(current).find((candidate) => candidate.id === modeId);
            if (!current.modeWritable ||
                currentChoice === undefined ||
                (expected !== undefined && !sameOptionWrite(currentChoice.write, expected.write)))
                throw LlmError.fromFailure({
                    message: 'This member mode cannot be changed',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            if (this.access.handoffPending(sessionId) || this.access.running?.(sessionId) === true)
                throw LlmError.fromFailure({
                    message: 'Member started running; retry after it settles',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            const binding = await this.access.storage.readLatestBinding(sessionId);
            if (binding?.status !== 'ok' || binding.binding.provider !== `acp-${this.profileId}`)
                throw LlmError.fromFailure({
                    message: 'The original ACP binding is unavailable',
                    code: 'ACP_BINDING_UNAVAILABLE',
                });
            const currentRuntime = this.access.runtime(sessionId);
            if (currentRuntime?.isBusy || (current.freshness === 'stale' && currentRuntime !== undefined))
                throw LlmError.fromFailure({
                    message: 'Member started running; retry after it settles',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            if (currentRuntime !== undefined)
                this.assertRuntime(sessionId, currentRuntime);
            this.assertSessionOwner(sessionId, owner);
            if (this.access.running?.(sessionId) === true)
                throw LlmError.fromFailure({
                    message: 'Session started running; retry after it settles',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            const intent = { bindingKey: modeIntentBindingKey(binding.binding), modeId };
            // Save before contacting the Agent: a disconnected write remains visible and is retried before the next prompt.
            signal?.throwIfAborted();
            authorize?.();
            await this.access.storage.writeModeIntent(sessionId, intent);
            try {
                if (current.freshness === 'live' && currentRuntime && !currentRuntime.isBusy) {
                    await this.access.restoreCancelledRuntime(sessionId, currentRuntime);
                    this.assertRuntime(sessionId, currentRuntime);
                    await this.applyMemberMode(sessionId, currentRuntime);
                }
            }
            finally {
                this.access.changed(sessionId);
            }
        });
        return await this.agentSessionSnapshot(sessionId);
    }
    async applyMemberMode(sessionId, runtime) {
        const intent = await this.access.storage?.readModeIntent(sessionId);
        if (intent === undefined)
            return;
        const binding = await this.access.storage?.readLatestBinding(sessionId);
        if (binding?.status !== 'ok' || intent.bindingKey !== modeIntentBindingKey(binding.binding)) {
            await this.access.storage?.clearModeIntent(sessionId, intent);
            return;
        }
        const choice = this.nativeModeChoice(sessionId, runtime, intent.modeId);
        if (choice === undefined)
            throw memberModeError(this.access.locale?.(), 'unsupported');
        this.assertRuntimeOwner(sessionId, runtime);
        if (!choice.current) {
            if (choice.write.kind === 'mode') {
                if (!runtime.setMode)
                    throw memberModeError(this.access.locale?.(), 'controlUnavailable');
                await runtime.setMode(choice.write.id);
            }
            else {
                if (!runtime.setConfigOption)
                    throw memberModeError(this.access.locale?.(), 'controlUnavailable');
                await runtime.setConfigOption(choice.write.id, choice.write.value);
            }
            if (!teamModeChoices(this.liveAgentSessionSnapshot(sessionId, runtime)).some((choice) => choice.id === intent.modeId && choice.current))
                throw memberModeError(this.access.locale?.(), 'settingUnconfirmed');
        }
        this.assertRuntimeOwner(sessionId, runtime);
        await this.access.persistSnapshot(sessionId, runtime);
        this.rememberConfirmedUserMode(sessionId, runtime, choice.write.kind === 'mode'
            ? { kind: 'legacy', id: choice.write.id }
            : { kind: 'config', id: choice.write.id, value: choice.write.value }, binding.binding);
        // Consume only the confirmed choice. A later user selection must survive this completion.
        await this.access.storage?.clearModeIntent(sessionId, intent);
        this.access.changed(sessionId);
    }
    async readAgentSessionSnapshot(sessionId) {
        const runtime = this.access.runtime(sessionId);
        if (runtime !== undefined)
            return this.liveAgentSessionSnapshot(sessionId, runtime);
        if (this.access.storage === undefined)
            throw LlmError.fromFailure({ message: 'ACP sidecar is unavailable', code: 'ACP_BINDING_UNAVAILABLE' });
        const lookup = await this.access.storage.readLatestBinding(sessionId);
        if (lookup?.status !== 'ok')
            throw LlmError.fromFailure({
                message: 'No established ACP Agent session is available',
                code: 'ACP_SESSION_UNAVAILABLE',
            });
        const snapshot = await this.access.storage.readOptionSnapshot(sessionId);
        if (snapshot === undefined)
            throw LlmError.fromFailure({
                message: 'No last-known Agent session controls are available',
                code: 'ACP_SESSION_OPTIONS_UNAVAILABLE',
            });
        const configOptions = snapshot.options.map((option) => typeof option.value === 'boolean'
            ? {
                type: 'boolean',
                id: option.id,
                name: option.name,
                ...(option.category === null ? {} : { category: option.category }),
                currentValue: option.value,
            }
            : {
                type: 'select',
                id: option.id,
                name: option.name,
                ...(option.category === null ? {} : { category: option.category }),
                currentValue: option.value,
                options: (option.values ?? []).map((value, index) => ({
                    value,
                    name: (acpConfigOptionKind(option) === 'mode'
                        ? (snapshot.modes?.availableModes.find((mode) => mode.id === value)?.name ??
                            (option.modeNames?.[index] || value))
                        : value === option.value
                            ? option.selectedName
                            : undefined) ?? value,
                })),
            });
        return {
            sessionId,
            profileId: this.profileId,
            freshness: 'stale',
            editable: false,
            configOptions,
            modes: snapshot.modes?.availableModes ?? null,
            currentModeId: snapshot.currentModeId,
            contextUsage: snapshot.contextUsage === undefined || snapshot.contextUsage === null
                ? null
                : {
                    used: snapshot.contextUsage.used,
                    size: snapshot.contextUsage.size,
                    percent: snapshot.contextUsage.size > 0
                        ? Math.round((snapshot.contextUsage.used / snapshot.contextUsage.size) * 1000) / 10
                        : 0,
                    cost: snapshot.contextUsage.cost ?? null,
                },
            note: 'Last known Agent session state; supported modes may be saved for the next run. Other settings require a connection.',
        };
    }
    async setAgentSessionOption(sessionId, request, signal, authorize) {
        // The Host and the ACP connection each serialize changes. Recheck on both
        // queues, then let the session owner settle any request already dispatched.
        const checkAccess = () => {
            signal?.throwIfAborted();
            authorize?.();
        };
        checkAccess();
        if (this.access.runtime(sessionId) === undefined) {
            const owner = this.access.sessionOwner(sessionId);
            const snapshot = await this.agentSessionSnapshot(sessionId);
            signal?.throwIfAborted();
            this.assertSessionOwner(sessionId, owner);
            const choice = teamModeChoices(snapshot).find(({ write }) => sameOptionWrite(write, request));
            if (choice !== undefined && snapshot.modeWritable)
                return await this.setTeamMemberMode(sessionId, choice.id, {
                    expected: { owner, write: request },
                    signal,
                    authorize,
                });
        }
        return await this.serializeSessionControlWrite(sessionId, async (owner) => {
            checkAccess();
            const runtime = this.access.runtime(sessionId);
            if (runtime === undefined || this.access.handoffPending(sessionId))
                throw LlmError.fromFailure({
                    message: 'Agent session is not live or is currently running',
                    code: 'ACP_SESSION_OPTIONS_READ_ONLY',
                });
            this.assertRuntime(sessionId, runtime);
            await this.access.restoreCancelledRuntime(sessionId, runtime);
            this.assertRuntime(sessionId, runtime);
            const selectionBeforeWrite = this.modeSelectionForRequest(runtime, request);
            const selectionBindingBefore = selectionBeforeWrite === undefined ? undefined : await this.readBindingForUserMode(sessionId);
            if (selectionBeforeWrite !== undefined && selectionBindingBefore === undefined)
                throw LlmError.fromFailure({
                    message: 'The ACP session binding is unavailable for this mode change',
                    code: 'ACP_BINDING_UNAVAILABLE',
                });
            this.assertRuntime(sessionId, runtime);
            checkAccess();
            const beforeDispatch = () => {
                checkAccess();
                this.assertSessionOwner(sessionId, owner);
                this.assertRuntimeOwner(sessionId, runtime);
            };
            if (request.kind === 'mode') {
                if (runtime.setMode === undefined)
                    throw LlmError.fromFailure({
                        message: 'This Agent does not expose mode controls',
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                if (runtime.modes === undefined || !runtime.modes.availableModes.some((mode) => mode.id === request.id))
                    throw LlmError.fromFailure({
                        message: `Agent mode "${request.id}" is not available`,
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                await runtime.setMode(request.id, undefined, beforeDispatch);
            }
            else {
                const option = runtime.configOptions?.find((candidate) => candidate.id === request.id);
                if (option === undefined || isAcpModelOrReasoningOption(option)) {
                    throw LlmError.fromFailure({
                        message: 'Model and reasoning controls are managed by the DSH model picker',
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                }
                if (option.type === 'select' &&
                    (typeof request.value !== 'string' || !acpSelectValues(option).has(request.value)))
                    throw LlmError.fromFailure({
                        message: `Agent option "${request.id}" does not allow that value`,
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                if (option.type === 'boolean' && typeof request.value !== 'boolean')
                    throw LlmError.fromFailure({
                        message: `Agent option "${request.id}" expects a boolean`,
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                if (runtime.setConfigOption === undefined)
                    throw LlmError.fromFailure({
                        message: 'This Agent does not expose session controls',
                        code: 'ACP_CONFIG_UNSUPPORTED',
                    });
                await runtime.setConfigOption(request.id, request.value, undefined, beforeDispatch);
            }
            this.assertRuntimeOwner(sessionId, runtime);
            await this.access.persistSnapshot(sessionId, runtime);
            if (!confirmsAgentOption(runtime, request))
                throw LlmError.fromFailure({
                    message: 'The Agent did not confirm the selected setting',
                    code: 'ACP_CONFIG_SYNC_FAILED',
                });
            if (selectionBeforeWrite !== undefined) {
                const bindingAfter = await this.readBindingForUserMode(sessionId);
                if (bindingAfter === undefined ||
                    modeIntentBindingKey(bindingAfter) !== modeIntentBindingKey(selectionBindingBefore))
                    throw LlmError.fromFailure({
                        message: 'The ACP session binding changed while saving its mode',
                        code: 'ACP_BINDING_UNAVAILABLE',
                    });
                this.rememberConfirmedUserMode(sessionId, runtime, selectionBeforeWrite, bindingAfter);
                const intent = await this.access.storage?.readModeIntent(sessionId);
                if (intent !== undefined)
                    await this.access.storage?.clearModeIntent(sessionId, intent);
            }
            return this.liveAgentSessionSnapshot(sessionId, runtime);
        });
    }
    rememberFirstTurnMode(sessionId, runtime, choices, binding) {
        for (const choice of choices) {
            const mode = this.modeSelectionForRequest(runtime, choice);
            if (mode)
                this.rememberConfirmedUserMode(sessionId, runtime, mode, binding);
        }
    }
    modeSelectionForRequest(runtime, request) {
        if (request.kind === 'mode')
            return { kind: 'legacy', id: request.id };
        const option = runtime.configOptions?.find((candidate) => candidate.id === request.id);
        if (!option || acpConfigOptionKind(option) !== 'mode' || typeof request.value !== 'string')
            return undefined;
        return { kind: 'config', id: request.id, value: request.value };
    }
    async readBindingForUserMode(sessionId) {
        const lookup = await this.access.storage?.readLatestBinding(sessionId);
        if (lookup?.status !== 'ok' ||
            lookup.binding.provider !== `acp-${this.profileId}` ||
            lookup.binding.profileId !== this.profileId)
            return undefined;
        return lookup.binding;
    }
    rememberConfirmedUserMode(sessionId, runtime, selection, binding) {
        const owner = this.access.owner(runtime);
        if (owner === undefined) {
            this.confirmedModes.delete(sessionId);
            return;
        }
        this.assertRuntimeOwner(sessionId, runtime);
        this.confirmedModes.set(sessionId, {
            ...selection,
            bindingKey: modeIntentBindingKey(binding),
            agentSessionId: binding.agentSessionId,
            owner,
            needsRestore: false,
        });
    }
    markConfirmedUserModeForRestore(sessionId, runtime, settingsChanged = false) {
        if (!settingsChanged && runtime.cancelledSessionRefreshPending !== true)
            return;
        const selection = this.confirmedModes.get(sessionId);
        if (selection === undefined ||
            selection.agentSessionId !== (settingsChanged ? runtime.acpSessionId : runtime.cancelledSessionRefreshBindingId) ||
            selection.owner !== this.access.owner(runtime))
            return;
        // A vendor may change modes while handling the turn. Preserve only the
        // last mode the user explicitly selected; never overwrite a newer Agent
        // mode update with that older choice after the cancelled session reloads.
        if (!this.confirmedModeSelection(runtime, selection)) {
            this.confirmedModes.delete(sessionId);
            return;
        }
        this.confirmedModes.set(sessionId, { ...selection, needsRestore: true });
    }
    confirmedModeSelection(runtime, selection) {
        if (selection.kind === 'legacy')
            return (runtime.currentModeId ?? runtime.modes?.currentModeId) === selection.id;
        return (runtime.configOptions?.some((option) => option.id === selection.id && option.currentValue === selection.value) ===
            true);
    }
    async restoreConfirmedUserMode(sessionId, runtime, binding) {
        const selection = this.confirmedModes.get(sessionId);
        if (selection === undefined)
            return true;
        if (selection.bindingKey !== modeIntentBindingKey(binding) ||
            selection.agentSessionId !== binding.agentSessionId ||
            selection.owner !== this.access.owner(runtime)) {
            this.confirmedModes.delete(sessionId);
            return true;
        }
        if (!selection.needsRestore)
            return true;
        if (selection.kind === 'legacy') {
            if (!runtime.modes?.availableModes.some((mode) => mode.id === selection.id))
                return false;
            if ((runtime.currentModeId ?? runtime.modes.currentModeId) !== selection.id) {
                if (runtime.setMode === undefined)
                    return false;
                await runtime.setMode(selection.id);
            }
        }
        else {
            const option = runtime.configOptions?.find((candidate) => candidate.id === selection.id);
            if (option === undefined || option.type !== 'select' || !acpSelectValues(option).has(String(selection.value)))
                return false;
            if (option.currentValue !== selection.value) {
                if (runtime.setConfigOption === undefined)
                    return false;
                await runtime.setConfigOption(selection.id, selection.value);
            }
        }
        if (!this.confirmedModeSelection(runtime, selection))
            return false;
        this.confirmedModes.set(sessionId, { ...selection, needsRestore: false });
        return true;
    }
    async serializeSessionControlWrite(sessionId, operation) {
        const owner = this.access.sessionOwner(sessionId);
        this.assertAdmission(owner);
        const previous = this.writes.get(sessionId) ?? Promise.resolve();
        let release;
        const tail = new Promise((resolve) => {
            release = resolve;
        });
        this.writes.set(sessionId, tail);
        await previous;
        try {
            this.assertAdmission(owner);
            this.assertSessionOwner(sessionId, owner);
            return await operation(owner);
        }
        finally {
            release();
            if (this.writes.get(sessionId) === tail)
                this.writes.delete(sessionId);
        }
    }
    async waitForSessionControlWrite(sessionId, signal) {
        const pending = this.writes.get(sessionId);
        if (pending === undefined)
            return;
        if (signal?.aborted === true)
            signal.throwIfAborted();
        if (signal === undefined)
            return await pending;
        let onAbort;
        try {
            await Promise.race([
                pending,
                new Promise((_, reject) => {
                    onAbort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
                    signal.addEventListener('abort', onAbort, { once: true });
                }),
            ]);
            signal.throwIfAborted();
        }
        finally {
            if (onAbort !== undefined)
                signal.removeEventListener('abort', onAbort);
        }
    }
    liveAgentSessionSnapshot(sessionId, runtime) {
        const options = runtime.configOptions === undefined
            ? null
            : runtime.configOptions.map((option) => {
                if (option.type === 'boolean')
                    return {
                        type: 'boolean',
                        id: option.id,
                        name: option.name,
                        ...(option.description === undefined ? {} : { description: option.description }),
                        ...(option.category === undefined ? {} : { category: option.category }),
                        currentValue: option.currentValue,
                    };
                return {
                    type: 'select',
                    id: option.id,
                    name: option.name,
                    ...(option.description === undefined ? {} : { description: option.description }),
                    ...(option.category === undefined ? {} : { category: option.category }),
                    currentValue: option.currentValue,
                    options: option.options.map((entry) => 'options' in entry
                        ? {
                            group: entry.group,
                            name: entry.name,
                            options: entry.options.map((value) => ({
                                value: value.value,
                                name: value.name,
                                ...(value.description === undefined ? {} : { description: value.description }),
                            })),
                        }
                        : {
                            value: entry.value,
                            name: entry.name,
                            ...(entry.description === undefined ? {} : { description: entry.description }),
                        }),
                };
            });
        const modes = runtime.modes?.availableModes?.map((mode) => ({
            id: mode.id,
            name: mode.name,
            ...(mode.description === undefined ? {} : { description: mode.description }),
        })) ?? null;
        const usage = runtime.contextUsage;
        return {
            sessionId,
            profileId: this.profileId,
            freshness: 'live',
            editable: runtime.isBusy !== true,
            configOptions: options,
            modes,
            currentModeId: runtime.currentModeId ?? runtime.modes?.currentModeId ?? null,
            contextUsage: usage === undefined
                ? null
                : {
                    used: usage.used,
                    size: usage.size,
                    percent: usage.size > 0 ? Math.round((usage.used / usage.size) * 1000) / 10 : 0,
                    cost: usage.cost === undefined ? null : usage.cost,
                },
            note: null,
        };
    }
    /** Directory handoff keeps the same Host owner and requires an explicit mode restore. */
    advanceBinding(sessionId, previous, next) {
        const mode = this.confirmedModes.get(sessionId);
        if (mode !== undefined && mode.agentSessionId === previous.agentSessionId)
            this.confirmedModes.set(sessionId, {
                ...mode,
                bindingKey: modeIntentBindingKey(next),
                agentSessionId: next.agentSessionId,
                needsRestore: true,
            });
    }
    needsModeRestore(sessionId, binding) {
        const mode = this.confirmedModes.get(sessionId);
        if (mode === undefined || binding === undefined)
            return false;
        if (mode.bindingKey !== modeIntentBindingKey(binding) || mode.agentSessionId !== binding.agentSessionId) {
            this.confirmedModes.delete(sessionId);
            return false;
        }
        return mode.needsRestore;
    }
    forget(sessionId) {
        this.confirmedModes.delete(sessionId);
    }
    /** Fence this exact owner's controls until its runtime cleanup has finished.
     * A dormant member can retain its Host Session after releasing its runtime. */
    async retireSession(sessionId, owner) {
        const previous = this.retiringOwners.get(owner) ?? 0;
        this.retiringOwners.set(owner, previous + 1);
        if (previous === 0)
            this.notifyControlAvailability(sessionId);
        let released = false;
        const release = () => {
            if (released)
                return;
            released = true;
            const remaining = this.retiringOwners.get(owner) - 1;
            if (remaining === 0) {
                this.retiringOwners.delete(owner);
                this.notifyControlAvailability(sessionId);
            }
            else
                this.retiringOwners.set(owner, remaining);
        };
        try {
            await this.waitForSessionControlWrite(sessionId);
            if (this.confirmedModes.get(sessionId)?.owner === owner)
                this.confirmedModes.delete(sessionId);
            return release;
        }
        catch (error) {
            release();
            throw error;
        }
    }
    /** Stop queued/future writes, then keep dependencies alive until accepted writes finish. */
    async close() {
        this.accepting = false;
        await Promise.all([...this.writes.values()]);
        this.confirmedModes.clear();
    }
    assertAdmission(owner) {
        if (!this.admitsOwner(owner))
            throw LlmError.fromFailure({
                message: 'Agent session controls are closing',
                code: 'ACP_SESSION_OPTIONS_READ_ONLY',
            });
    }
    admitsOwner(owner) {
        return this.accepting && (owner === undefined || !this.retiringOwners.has(owner));
    }
    notifyControlAvailability(sessionId) {
        try {
            this.access.changed(sessionId);
        }
        catch {
            /* A UI observer cannot interrupt the owner's control or runtime cleanup. */
        }
    }
    assertSessionOwner(sessionId, owner) {
        if (this.access.sessionOwner(sessionId) !== owner)
            throw LlmError.fromFailure({
                message: 'Agent session owner changed before its controls could be written',
                code: 'ACP_SESSION_OPTIONS_READ_ONLY',
            });
    }
    /** Completion may drain after close, but never publish a choice under a replacement Host owner. */
    assertRuntimeOwner(sessionId, runtime) {
        const owner = this.access.sessionOwner(sessionId);
        if (this.access.runtime(sessionId) !== runtime || (owner !== undefined && this.access.owner(runtime) !== owner))
            throw LlmError.fromFailure({
                message: 'Agent session owner changed while configuring its controls',
                code: 'ACP_SESSION_OPTIONS_READ_ONLY',
            });
    }
    assertRuntime(sessionId, runtime) {
        const owner = this.access.sessionOwner(sessionId);
        this.assertAdmission(owner);
        if (this.access.runtime(sessionId) !== runtime ||
            runtime.isBusy === true ||
            this.access.running?.(sessionId) === true ||
            (owner !== undefined && this.access.owner(runtime) !== owner))
            throw LlmError.fromFailure({
                message: 'Agent session changed or started running; retry after it settles',
                code: 'ACP_SESSION_OPTIONS_READ_ONLY',
            });
    }
}
/** Flatten ACP select values without assuming whether the agent groups them. */
export function acpSelectValues(option) {
    if (option?.type !== 'select')
        return new Set();
    return new Set(option.options.flatMap((entry) => ('options' in entry ? entry.options : [entry])).map((entry) => entry.value));
}
//# sourceMappingURL=session-controls.js.map