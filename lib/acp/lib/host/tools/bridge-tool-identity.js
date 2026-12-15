import { rejectPermissionOnce } from "../../domain/policy/permissions.js";
import { antigravityTitledTool, antigravityToolIdentity } from "../../agents/antigravity.js";
import { codeBuddyConflictsWithTool, codeBuddyDeferredInput } from "../../agents/codebuddy.js";
import { codexMcpInput, codexElicitationTool, codexConflictsWithTool } from "../../agents/codex.js";
import { devinTitledTool, devinToolTitleHint } from "../../agents/devin.js";
import { qualifiedMcpTool } from "../../agents/mcp-tool.js";
/** Resolve wire evidence against the advertised directory of this specific connection. */
export function bridgeToolIdentity(wireProfile, serverName, definitions, directory) {
    const identityOf = (call, peerIdentity) => {
        if (wireProfile === 'antigravity')
            return antigravityToolIdentity(call, serverName);
        const meta = call._meta?.claudeCode;
        const candidates = [];
        if (peerIdentity)
            candidates.push({ tool: qualifiedMcpTool(serverName, peerIdentity.qualifiedName), source: peerIdentity.source });
        const deferred = wireProfile === 'codebuddy' ? codeBuddyDeferredInput(call, serverName) : undefined;
        if (deferred)
            candidates.push({ tool: deferred.tool, source: 'codebuddy-deferred-input' });
        if (wireProfile === 'codex' || wireProfile === 'codebuddy') {
            const input = codexMcpInput(call, serverName);
            if (input)
                candidates.push({ tool: input.tool, source: 'codex-input' });
        }
        if (meta?.toolName != null)
            candidates.push({ tool: qualifiedMcpTool(serverName, meta.toolName), source: 'claude-meta' });
        if (call._meta?.['cognition.ai/toolName'] != null)
            candidates.push({ tool: qualifiedMcpTool(serverName, call._meta['cognition.ai/toolName']), source: 'devin-meta' });
        if (typeof call.name === 'string' && call.name.startsWith('mcp__'))
            candidates.push({ tool: qualifiedMcpTool(serverName, call.name), source: 'name' });
        // Only runtime-specific, complete labels identify a server. A bare native
        // name alone never grants approval; Devin may also repeat the exact native
        // name alongside its complete server label, which must agree byte-for-byte.
        if (candidates.length === 0 && wireProfile === 'devin') {
            const title = devinTitledTool(call.title);
            if (title !== undefined && (call.name == null || call.name === title))
                candidates.push({ tool: title, source: 'devin-title' });
        }
        const first = candidates[0];
        if (first === undefined)
            return call.name == null ? {} : { source: 'name' };
        // A CodeBuddy connection may also send ordinary ACP-qualified calls; keep
        // that pre-existing exact-name path. Codex metadata alone is not a
        // substitute for CodeBuddy's deferred envelope on this runtime.
        if (wireProfile === 'codebuddy' &&
            deferred === undefined &&
            !candidates.some((candidate) => candidate.source === 'name'))
            return { source: first.source };
        if (first.tool === undefined ||
            candidates.some((candidate) => candidate.tool !== first.tool) ||
            (call.name != null &&
                call.name !== first.tool &&
                qualifiedMcpTool(serverName, call.name) !== first.tool &&
                !(wireProfile === 'codebuddy' && deferred !== undefined && call.name === 'DeferExecuteTool')))
            return { source: first.source };
        return { tool: first.tool, source: first.source };
    };
    const definitionOf = (call, peerIdentity) => {
        const tool = identityOf(call, peerIdentity).tool;
        return tool === undefined ? undefined : definitions.get(tool);
    };
    const elicitationTarget = (request, call) => {
        const tool = wireProfile === 'codex' ? codexElicitationTool(request, call, serverName) : undefined;
        return tool === undefined ? undefined : definitions.get(tool);
    };
    const inspectPermission = async (request, peerIdentity) => {
        directory.clearPermission(request);
        const captured = directory.capturePrompt();
        const capturedPrompt = captured.signal;
        const call = request.toolCall;
        const identity = identityOf(call, peerIdentity);
        const meta = call._meta?.claudeCode;
        const source = identity.source;
        const titleName = wireProfile === 'devin'
            ? devinToolTitleHint(call.title)
            : wireProfile === 'antigravity'
                ? antigravityTitledTool(call.title, serverName)
                : undefined;
        const facts = {
            ...(source === undefined ? {} : { identitySource: source }),
            structuredIdentityPresent: call.name != null ||
                meta?.toolName != null ||
                call._meta?.['cognition.ai/toolName'] != null ||
                source === 'codex-input' ||
                source === 'codebuddy-deferred-input' ||
                source === 'antigravity-meta',
            titleMatchesCurrentTool: titleName !== undefined && definitions.has(titleName),
        };
        // This lease owns only its advertised DSH tools. A native Agent tool has
        // the ACP prompt/connection lifetime even when an unrelated Host tool
        // registration has retired this bridge. A matching DSH title remains
        // ambiguous evidence and must not bypass the bridge's liveness fence.
        if (identity.tool === undefined && !facts.titleMatchesCurrentTool)
            return { ...facts, reason: 'identity-unmatched' };
        if (!directory.isLive())
            return { ...facts, reason: 'inactive-connection' };
        if (capturedPrompt === undefined || capturedPrompt.aborted)
            return { ...facts, reason: 'inactive-prompt' };
        const captureFence = (definition, revocationOnly = false) => directory.capturePermission(request, captured, definition, revocationOnly);
        const definition = identity.tool === undefined ? undefined : definitions.get(identity.tool);
        if (definition === undefined) {
            // An identified call to our own server with an unknown name cannot
            // execute, even after approval. Do not ask a user to repair a protocol
            // error, and never strip markup or guess arguments to make it runnable.
            if (identity.tool !== undefined)
                return { ...facts, reason: 'invalid-tool-name', response: rejectPermissionOnce(request) };
            // A matching title alone cannot authorize execution. It only
            // keeps this ambiguous manual question revocable with its advertised target.
            const titleTarget = titleName === undefined ? undefined : definitions.get(titleName);
            if (titleTarget !== undefined)
                captureFence(titleTarget, true);
            return { ...facts, reason: 'identity-unmatched' };
        }
        // The tool was replaced or revoked after this connection advertised it.
        // Approval could not make it executable, so refuse this one request and
        // leave the connection's remaining tools usable.
        if (!directory.isDefinitionLive(definition))
            return {
                ...facts,
                toolName: definition.name,
                reason: 'invalid-tool-name',
                response: rejectPermissionOnce(request),
            };
        captureFence(definition);
        const verified = source !== undefined &&
            source !== 'devin-title' &&
            source !== 'antigravity-title' &&
            !(wireProfile === 'codebuddy' && codeBuddyConflictsWithTool(call, serverName, definition.name)) &&
            !(wireProfile === 'codex' && codexConflictsWithTool(call, serverName, definition.name));
        return {
            ...facts,
            toolName: definition.name,
            reason: 'approval-required',
            ...(verified && { verifiedToolName: definition.name }),
        };
    };
    return { identityOf, definitionOf, elicitationTarget, inspectPermission };
}
//# sourceMappingURL=bridge-tool-identity.js.map