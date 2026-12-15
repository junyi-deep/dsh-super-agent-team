/** Wire evidence is accepted only from ordinary ACP JSON objects. */
export function plainToolRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return undefined;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null ? value : undefined;
}
export function qualifiedMcpTool(serverName, value) {
    const prefix = `mcp__${serverName}__`;
    return typeof value === 'string' && value.startsWith(prefix) ? value.slice(prefix.length) : undefined;
}
//# sourceMappingURL=mcp-tool.js.map