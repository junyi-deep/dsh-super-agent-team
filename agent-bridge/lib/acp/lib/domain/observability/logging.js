// Only diagnostic identifiers belong here. Callers keep prompt text and credentials out of log fields.
const fieldOrder = ['dshSessionId', 'acpProvider', 'operation', 'result'];
function formatAcpLogFields(fields) {
    if (fields === undefined)
        return '';
    const parts = [];
    for (const key of fieldOrder) {
        const value = fields[key];
        if (value !== undefined)
            parts.push(`${key}=${value.replace(/[\r\n\t]+/g, ' ').trim()}`);
    }
    return parts.length === 0 ? '' : ` [${parts.join(' ')}]`;
}
export function createAcpLogger(sink) {
    return {
        info(message, fields) {
            sink.info(message + formatAcpLogFields(fields));
        },
        warn(message, fields) {
            sink.warn(message + formatAcpLogFields(fields));
        },
        error(message, fields) {
            sink.error(typeof message === 'string' ? message + formatAcpLogFields(fields) : message);
        },
    };
}
//# sourceMappingURL=logging.js.map