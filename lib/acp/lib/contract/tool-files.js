import { redactSecretText } from "./redaction.js";
/** A log-only, turn-local summary. Paths are display labels, never open-file targets. */
export const toolFilesRecord = 'plugin:dsh-acp-adapter/tool-files';
export const maxToolFiles = 32;
export function isToolFileLabel(value) {
    return (typeof value === 'string' &&
        value.length > 0 &&
        value.length <= 256 &&
        !/[\\:\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value) &&
        value.split('/').every((part) => part.trim() !== '' && part !== '..' && part !== '.') &&
        redactSecretText(value) === value);
}
//# sourceMappingURL=tool-files.js.map