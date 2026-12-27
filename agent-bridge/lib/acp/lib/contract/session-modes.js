import { acpSelectOption } from "./config-options.js";
export function teamModeChoices(snapshot) {
    const option = acpSelectOption(snapshot.configOptions, 'mode');
    if (option !== undefined) {
        return option.options
            .flatMap((entry) => ('options' in entry ? entry.options : [entry]))
            .map((value) => ({
            id: value.value,
            name: value.name,
            label: `${option.name}: ${value.name}`,
            current: value.value === option.currentValue,
            write: { kind: 'config', id: option.id, value: value.value },
        }));
    }
    return (snapshot.modes ?? []).map((mode) => ({
        id: mode.id,
        name: mode.name,
        label: mode.name,
        current: mode.id === snapshot.currentModeId,
        write: { kind: 'mode', id: mode.id },
    }));
}
/** Display the effective ACP mode, including an uncommitted next-run choice. */
export function teamModeLabel(snapshot, fallback) {
    const choices = teamModeChoices(snapshot);
    const selected = (snapshot.pendingModeId === undefined || snapshot.pendingModeId === null
        ? undefined
        : choices.find((choice) => choice.id === snapshot.pendingModeId)) ?? choices.find((choice) => choice.current);
    if (selected !== undefined)
        return selected.name;
    const modeOption = acpSelectOption(snapshot.configOptions, 'mode');
    if (modeOption !== undefined && modeOption.currentValue !== '')
        return modeOption.currentValue;
    return snapshot.currentModeId ?? fallback;
}
//# sourceMappingURL=session-modes.js.map