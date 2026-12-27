import { LlmError } from '@deepseek-ai/dsh-llm';
import { acpModelSelection } from "../../contract/model-selection.js";
import { acpSelectOption, isAcpModelOrReasoningOption } from "../../contract/config-options.js";
/** Probe sessions are disposable. An explicitly probed model may withdraw any option,
 * including the canonical mode. Never revive it from the initial legacy mode list. */
export function discoveredSessionOptions(source, model) {
    const selection = model && acpModelSelection(model);
    const catalog = source.modelConfigOptions;
    if (!catalog || !selection || selection.kind !== 'declared-model')
        return source;
    if (!Object.hasOwn(catalog, selection.value))
        return {};
    return {
        configOptions: catalog[selection.value],
        modes: acpSelectOption(source.configOptions, 'mode') ? undefined : source.modes,
    };
}
export function preselectionUnavailable() {
    return LlmError.fromFailure({
        code: 'ACP_CONFIG_UNSUPPORTED',
        message: 'The selected Agent setting is unavailable. Choose a current setting before sending.',
    });
}
export function offersFirstTurnOption(source, choice) {
    if (choice.kind === 'mode')
        return source.modes?.availableModes.some((mode) => mode.id === choice.id) === true;
    const option = source.configOptions?.find((option) => option.id === choice.id);
    if (!option || isAcpModelOrReasoningOption(option))
        return false;
    if (option.type === 'boolean')
        return typeof choice.value === 'boolean';
    return option.options.some((entry) => 'options' in entry ? entry.options.some((v) => v.value === choice.value) : entry.value === choice.value);
}
function current(source, choice) {
    return choice.kind === 'mode'
        ? (source.currentModeId ?? source.modes?.currentModeId) === choice.id
        : source.configOptions?.find((option) => option.id === choice.id)?.currentValue === choice.value;
}
export function confirmsAgentOption(source, choice) {
    return offersFirstTurnOption(source, choice) && current(source, choice);
}
export function updatedPreselection(previous, choice) {
    return [
        ...previous.filter((item) => item.kind !== choice.kind || (item.kind === 'config' && item.id !== choice.id)),
        choice,
    ];
}
/** Discovery describes another session. Live choices, including other choices invalidated by this write, must agree. */
export async function confirmFirstTurnOptions(runtime, selection, generation, signal) {
    if (selection.generation !== generation)
        throw preselectionUnavailable();
    return confirmSessionOptions(runtime, selection.choices, signal);
}
/** Apply choices to this established ACP session and recheck them immediately before dispatch. */
export async function confirmSessionOptions(runtime, choices, signal) {
    const verify = () => {
        signal?.throwIfAborted();
        if (!choices.every((choice) => confirmsAgentOption(runtime, choice)))
            throw LlmError.fromFailure({
                code: 'ACP_CONFIG_SYNC_FAILED',
                message: 'The Agent did not confirm the selected settings. No message was sent.',
            });
    };
    for (const choice of choices) {
        signal?.throwIfAborted();
        if (!offersFirstTurnOption(runtime, choice))
            throw preselectionUnavailable();
        if (current(runtime, choice))
            continue;
        if (choice.kind === 'mode' && runtime.setMode)
            await runtime.setMode(choice.id, signal);
        else if (choice.kind === 'config' && runtime.setConfigOption)
            await runtime.setConfigOption(choice.id, choice.value, signal);
        else
            throw preselectionUnavailable();
    }
    verify();
    return verify;
}
/** Present the intended choice explicitly. The discovery default never becomes a user instruction. */
export function withPreselection(snapshot, pending) {
    if (!pending?.choices.length)
        return snapshot;
    const selectedMode = pending.choices.find((choice) => choice.kind === 'mode');
    return {
        ...snapshot,
        preselected: pending.choices.map((choice) => choice.kind === 'config' ? { kind: choice.kind, id: choice.id, value: choice.value } : choice),
        ...(snapshot.preselection
            ? {
                currentModeId: selectedMode?.id ?? snapshot.currentModeId,
                configOptions: snapshot.configOptions?.map((option) => {
                    const chosen = pending.choices.find((choice) => choice.kind === 'config' && choice.id === option.id);
                    if (chosen?.kind === 'config' && option.type === 'boolean' && typeof chosen.value === 'boolean')
                        return { ...option, currentValue: chosen.value };
                    if (chosen?.kind === 'config' &&
                        option.type === 'select' &&
                        typeof chosen.value === 'string' &&
                        option.options.some((entry) => ('options' in entry ? entry.options : [entry]).some((item) => item.value === chosen.value)))
                        return { ...option, currentValue: chosen.value };
                    return option;
                }) ?? null,
            }
            : {}),
    };
}
//# sourceMappingURL=first-turn-options.js.map