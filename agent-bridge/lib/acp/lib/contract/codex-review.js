import { isReviewEnvironmentKey } from "./review-source.js";
import { validExecutableCommand } from "./agent-config.js";
import { ACP_CONFIG_IDENTIFIER_MAX } from "./config-options.js";
/** 2.17.0 bundles the first Codex CLI verified to acknowledge isolatedDynamicTools.
 * The App Server version and the actual thread are checked separately at runtime. */
export function supportsIsolatedCodexReview(version) {
    const match = typeof version === 'string' && /^2\.(\d+)\.\d+$/.exec(version);
    return !!match && Number(match[1]) >= 17;
}
export function isLocalCodexReviewProfile({ command, args, env, }) {
    return (validExecutableCommand(command) &&
        (command === 'codex-acp' || (command.startsWith('/') && command.endsWith('/codex-acp'))) &&
        args.length === 0 &&
        [env.HOME, env.CODEX_HOME].every((dir) => dir === undefined || dir.startsWith('/')) &&
        // The wrapper applies these overrides differently to ACP and its CLI forwarding command.
        Object.keys(env).every((key) => isReviewEnvironmentKey(key) || ['HOME', 'CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY'].includes(key)) &&
        !env.PATH?.split(':').some((dir) => !dir.startsWith('/')));
}
/** Codex advertises base model IDs and a separate reasoning-effort control. */
export function isCodexReviewModel(value) {
    return (typeof value === 'string' &&
        value.length <= ACP_CONFIG_IDENTIFIER_MAX &&
        /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/.test(value));
}
//# sourceMappingURL=codex-review.js.map