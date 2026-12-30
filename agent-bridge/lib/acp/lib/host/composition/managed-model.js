import { LlmError } from '@deepseek-ai/dsh-llm';
import { supportsAcpSessionControls } from "../../contract/model-transition.js";
import { isAcpAgentManagedModel } from "../../contract/model-selection.js";
import { acpModelConfigOption } from "../../contract/model-selection.js";
import { acpConfigOptionKind } from "../../contract/config-options.js";
import { acpLaunchFingerprintsCompatible } from "../../domain/session/launch-fingerprint.js";
import { sameSwitchableAgent, supportsAgentManagedModels } from "../../agents/compatibility.js";
import { modeIntentBindingKey, } from "../../persistence/sidecar.js";
import { AcpPromptNotDispatchedError } from "../../runtime/session/session-runtime.js";
import { readManagedModelFeedback, matchedManagedContextUsage } from "./managed-model-feedback.js";
/** Current selection, session composition and main-conversation identity must all agree. */
export function permitsManagedModelScope(ctx, agent, model) {
    return isAcpAgentManagedModel(model) && permitsOrdinaryModelScope(ctx, agent);
}
export function permitsOrdinaryModelScope(ctx, agent) {
    if (agent.session.header.origin === 'subagent')
        return false;
    const presets = ctx.get('agentPresets', false);
    const preset = presets?.presetForSession(agent.session);
    return supportsAcpSessionControls(preset) && presets?.composedPreset(agent.ctx) === preset;
}
export function managedModelUnavailable() {
    return LlmError.fromFailure({
        code: 'ACP_MODEL_SWITCH_UNAVAILABLE',
        message: 'Confirm the model in the original Agent session. If this mode has no Agent model control, choose a named model in the model picker.',
    });
}
export async function managedModelSnapshot(snapshot, sidecar, profile, launchFingerprint, localRecovery, named = false) {
    const sessionId = snapshot.sessionId;
    const lookup = await sidecar.readLatestBinding(sessionId);
    if (lookup?.status !== 'ok' || !supportsAgentManagedModels(lookup.binding.agent.name, profile))
        return snapshot;
    const binding = lookup.binding;
    if (!profile || !acpLaunchFingerprintsCompatible(binding.launchFingerprint, await launchFingerprint(profile)))
        return snapshot;
    const intent = named ? undefined : await sidecar.readManagedModelIntent(sessionId);
    if (!named && (!intent || intent.bindingKey !== modeIntentBindingKey(binding)))
        return snapshot;
    const option = snapshot.configOptions?.find((item) => item.type === 'select' && (named ? acpConfigOptionKind(item) === 'model' : item.id === intent?.optionId));
    const optionId = intent?.optionId ?? option?.id;
    if (!optionId)
        return snapshot;
    const choices = new Set(option?.type === 'select'
        ? option.options.flatMap((item) => ('options' in item ? item.options.map((entry) => entry.value) : [item.value]))
        : []);
    const feedback = await readManagedModelFeedback(sidecar, sessionId, binding, profile, choices);
    const { lastUsage: _lastUsage, possiblyDelivered, ...display } = feedback;
    const recovery = localRecovery ?? (await sidecar.readRecoveryState(sessionId));
    const confirmed = option?.type === 'select' && (named || (intent?.confirmed && option.currentValue === intent.target))
        ? option.currentValue
        : null;
    return {
        ...snapshot,
        contextUsage: matchedManagedContextUsage(snapshot.contextUsage, confirmed, feedback),
        managedModel: {
            optionId,
            confirmed,
            ...display,
            ...(confirmed === null && intent ? { requested: intent.target, recovery: 'unconfirmed' } : {}),
            ...(possiblyDelivered || recovery?.kind === 'outcome-unknown' ? { recovery: 'possibly-delivered' } : {}),
        },
    };
}
/** Check the actual connection after MCP setup. The pre-request check cannot witness this lease. */
export async function verifyManagedDispatch({ sidecar, sessionId, profile, runtime, bindingOf, eligible, apply, changed, }) {
    const bound = bindingOf(runtime);
    const current = await sidecar.readLatestBinding(sessionId);
    const selected = acpModelConfigOption(runtime.configOptions);
    if (!bound ||
        current?.status !== 'ok' ||
        !selected?.currentValue ||
        !sameSwitchableAgent(bound.agent.name, runtime.agentInfo?.name, profile) ||
        bound.agentSessionId !== runtime.acpSessionId ||
        modeIntentBindingKey(bound) !== modeIntentBindingKey(current.binding) ||
        !eligible())
        throw managedModelUnavailable();
    const bindingKey = modeIntentBindingKey(bound);
    const intent = await sidecar.readManagedModelIntent(sessionId);
    if (intent === undefined && bound.committedPromptOrdinal !== 0)
        throw managedModelUnavailable();
    if (intent !== undefined &&
        (!intent.confirmed || intent.bindingKey !== bindingKey || intent.optionId !== selected.id))
        throw managedModelUnavailable();
    const target = intent?.target ?? selected.currentValue;
    await apply(target);
    const effective = acpModelConfigOption(runtime.configOptions);
    if (effective?.id !== selected.id ||
        effective.currentValue !== target ||
        runtime.acpSessionId !== bound.agentSessionId ||
        !eligible())
        throw managedModelUnavailable();
    const receipt = {
        binding: bound,
        target,
        verify: () => {
            const actual = acpModelConfigOption(runtime.configOptions);
            if (actual?.id !== selected.id ||
                actual.currentValue !== target ||
                runtime.acpSessionId !== bound.agentSessionId ||
                bindingOf(runtime) !== bound)
                throw new AcpPromptNotDispatchedError();
        },
    };
    if (intent === undefined) {
        await sidecar.changeManagedModelIntent(sessionId, {
            bindingKey,
            optionId: selected.id,
            target,
            confirmed: true,
        });
        changed();
    }
    return receipt;
}
//# sourceMappingURL=managed-model.js.map