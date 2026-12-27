import { ACP_CONFIG_IDENTIFIER_MAX } from "./config-options.js";
// Interactive forms, delegation and extension-defined tools have different decision owners.
const reviewTools = new Set(['read', 'write', 'edit', 'patch', 'shell', 'glob', 'grep', 'webfetch', 'websearch']);
export function isOpenCodeReviewTool(name) {
    return name != null && reviewTools.has(name);
}
export function isLocalOpenCodeReviewProfile(profile, includeNpmShim = false) {
    const executable = profile.command.split(/[\\/]/).at(-1)?.toLowerCase();
    return ((executable === 'opencode' || executable === 'opencode.exe' || (includeNpmShim && executable === 'opencode.cmd')) &&
        profile.args.length === 1 &&
        profile.args[0] === 'acp');
}
/** A model explicitly chosen from the native catalog; OpenRouter IDs may include another slash. */
export function isOpenCodeReviewModel(value) {
    return (typeof value === 'string' &&
        value.length <= ACP_CONFIG_IDENTIFIER_MAX &&
        /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.:/-]*$/.test(value) &&
        !value.endsWith('/') &&
        !value.includes('//'));
}
//# sourceMappingURL=opencode-review.js.map