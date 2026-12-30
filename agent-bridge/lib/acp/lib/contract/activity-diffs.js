import { redactSecretText } from "./redaction.js";
/** Keep displayed differences exact, including when replaying older clipped or redacted records. */
export function completeDiffText(text) {
    return (!/\[(?:truncated|redacted|nested value omitted)\]|<redacted(?:-[a-z-]+)?>/.test(text) &&
        redactSecretText(text) === text);
}
export function activityDiffsOf(value) {
    const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const candidates = record(value) && Array.isArray(value.content) ? value.content : [value];
    const diffs = [];
    for (const item of candidates) {
        if (record(item) && item.type === 'diff') {
            // ACP permits a missing old side on creation. An invalid old side is not evidence of a creation.
            if (typeof item.path !== 'string' ||
                !item.path.trim() ||
                typeof item.newText !== 'string' ||
                (item.oldText != null && typeof item.oldText !== 'string') ||
                !completeDiffText(item.path) ||
                !completeDiffText(item.newText) ||
                (typeof item.oldText === 'string' && !completeDiffText(item.oldText)))
                return [];
            diffs.push({
                path: item.path,
                oldText: typeof item.oldText === 'string' ? item.oldText : null,
                newText: item.newText,
            });
        }
    }
    // A generic input.content is only a proposed write. It says nothing about prior bytes or success.
    return diffs;
}
//# sourceMappingURL=activity-diffs.js.map