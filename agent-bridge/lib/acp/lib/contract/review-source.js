import { ACP_CONFIG_IDENTIFIER_MAX } from "./config-options.js";
export function isReviewEnvironmentKey(key) {
    return /^(?:PATH|LANG|LANGUAGE|LC_\w+|TZ|(?:HTTPS?|ALL|NO)_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(key);
}
export function isReviewModelId(value) {
    return (typeof value === 'string' &&
        value.length > 0 &&
        value.length <= ACP_CONFIG_IDENTIFIER_MAX &&
        value.trim() === value &&
        !value.startsWith('-') &&
        !/[\u0000-\u001f\u007f]/.test(value));
}
/** Distinct from the actors whose permission requests the adapter can verify. */
export const reviewSourceNames = {
    devin: 'Devin',
    opencode: 'OpenCode',
    dsh: 'DSH',
    claude: 'Claude Agent',
    codex: 'Codex',
    codebuddy: 'CodeBuddy',
};
export const reviewSources = Object.keys(reviewSourceNames);
export function reviewSourceVia(via) {
    return reviewSources.find((source) => via === `${source}-ai`);
}
/** ':' cannot occur in an ACP profile id. This namespace never reaches the ACP launcher. */
export function nativeReviewProvider(profileId) {
    const provider = profileId.startsWith('dsh:') ? profileId.slice(4) : undefined;
    return provider && !/^acp-/i.test(provider) && /^[a-zA-Z0-9][\w.:/-]{0,127}$/.test(provider) ? provider : undefined;
}
export function isNativeReviewCatalog(value) {
    if (!value || typeof value !== 'object')
        return false;
    const catalog = value;
    return (typeof catalog.profileId === 'string' &&
        !!nativeReviewProvider(catalog.profileId) &&
        typeof catalog.name === 'string' &&
        typeof catalog.identity === 'string' &&
        /^[a-f0-9]{16}$/.test(catalog.identity) &&
        Array.isArray(catalog.models) &&
        catalog.models.every((m) => isReviewModelId(m?.id) && typeof m.name === 'string'));
}
//# sourceMappingURL=review-source.js.map