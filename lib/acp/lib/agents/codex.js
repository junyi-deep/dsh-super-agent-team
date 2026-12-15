import { isDeepStrictEqual } from 'node:util';
import { plainToolRecord } from "./mcp-tool.js";
/** Identifies the AIR wire format only. Each historical child still needs replay verification. */
export function isCodexMessageForkPeer(agent) {
    return agent?.name === '@agentclientprotocol/codex-acp';
}
export function codexMessageForkMeta(messageId) {
    return { jetbrains: { air: { fork: { version: 1, messageId } } } };
}
/** Codex exposes model-dependent reasoning choices; discovery remains serial. */
export const codexModelProbeOptions = {
    probeModelConfigOptions: true,
    probeModelConfigConcurrency: 1,
};
/** Codex and CodeBuddy may corroborate an MCP call with structured input. */
export function codexMcpInput(call, serverName) {
    if (call._meta?.is_mcp_tool_call !== true)
        return undefined;
    const input = plainToolRecord(call.rawInput);
    return input?.server === serverName && typeof input.tool === 'string' ? { tool: input.tool } : {};
}
/** A plain request_permission envelope has no extra fields or approval context. */
export function exactCodexMcpArguments(call, serverName, tool) {
    const input = plainToolRecord(call.rawInput);
    if (!input ||
        Object.keys(input).length !== 3 ||
        !['server', 'tool', 'arguments'].every((key) => Object.hasOwn(input, key)))
        return;
    if (!call._meta || Object.keys(call._meta).length !== 1)
        return;
    if (codexMcpInput(call, serverName)?.tool === tool)
        return plainToolRecord(input.arguments);
}
export function codexElicitationTool(request, call, serverName) {
    const form = request;
    if (request.mode !== 'form' ||
        request._meta?.codex_approval_kind !== 'mcp_tool_call' ||
        call === undefined ||
        form.toolCallId === undefined ||
        call.toolCallId !== form.toolCallId)
        return undefined;
    const tool = codexMcpInput(call, serverName)?.tool;
    if (!tool || (call.name != null && call.name !== tool && call.name !== `mcp__${serverName}__${tool}`))
        return undefined;
    if (call._meta?.claudeCode != null || call._meta?.['cognition.ai/toolName'] != null || call._meta?.mcp != null)
        return undefined;
    return tool;
}
/** Additional approval context, e.g. a connector or mandated reviewer, stays with the native form. */
export function codexElicitationPolicyAvailable(peer, params, call) {
    if (peer !== '@agentclientprotocol/codex-acp' || call.status === 'completed' || call.status === 'failed')
        return false;
    if (!call._meta || Object.keys(call._meta).some((key) => key !== 'is_mcp_tool_call'))
        return false;
    const meta = params._meta;
    if (!meta || meta.codex_approval_kind !== 'mcp_tool_call')
        return false;
    const recognized = [
        'codex_approval_kind',
        'persist',
        'tool_title',
        'tool_description',
        'tool_params',
        'tool_params_display',
    ];
    if (Object.keys(meta).some((key) => !recognized.includes(key)))
        return false;
    const input = plainToolRecord(call.rawInput);
    return (input !== undefined &&
        call._meta.is_mcp_tool_call === true &&
        (!Object.hasOwn(meta, 'tool_params') || isDeepStrictEqual(meta.tool_params, input.arguments)));
}
export function codexConflictsWithTool(call, serverName, tool) {
    const input = plainToolRecord(call.rawInput);
    return ((input !== undefined &&
        ((Object.hasOwn(input, 'server') && input.server !== serverName) ||
            (Object.hasOwn(input, 'tool') && input.tool !== tool))) ||
        (call._meta != null && Object.hasOwn(call._meta, 'is_mcp_tool_call') && call._meta.is_mcp_tool_call !== true));
}
//# sourceMappingURL=codex.js.map