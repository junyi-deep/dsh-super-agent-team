/** The optional Host bundle owns this source. Never infer it from the continuation text. */
export function isAutoResumeMessage(message) {
    if (typeof message !== 'object' || message === null || !('source' in message))
        return false;
    const { source } = message;
    return typeof source === 'object' && source !== null && 'kind' in source && source.kind === 'session-auto-resume';
}
/** Use the Gateway principal on both live input and historical projections. */
export function isShareViewerMessage({ source }) {
    return !!source && 'principal' in source && String(source.principal?.kind) === 'share-viewer';
}
//# sourceMappingURL=message-source.js.map