function teamMcpNames(serverName, definitions) {
  // Claude Code qualifies even tools whose DSH names already start with mcp__.
  const budget = 64 - `mcp__${serverName}__`.length
  if (budget < 18) throw Error('ACP MCP server name exceeds the tool name budget')
  const aliases = new Map()
  // Accept exact legacy names, but never add a second entry to tools/list.
  const byName = new Map(definitions)
  // Reserve all native names first, including normalizations used by OpenCode
  // on Windows. A collision must never redirect an old call or project grant.
  const reserved = new Set(
    [...definitions.keys()].map((name) => name.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase()),
  )
  for (const name of [...definitions.keys()].sort()) {
    if (name.length <= budget && /^[a-zA-Z0-9_-]+$/.test(name)) continue
    const stem = name
      .replace(/^mcp__([a-zA-Z0-9-]+)__\1_/, '$1_')
      .replace(/^mcp__/, '')
      .replace(/[^a-zA-Z0-9-]+/g, '_')
      .slice(0, budget - 17)
    let alias
    for (let attempt = 0; ; attempt++) {
      const hash = createHash('sha256')
        .update(JSON.stringify([name, attempt]))
        .digest('hex')
      alias = `${stem}_${hash.slice(0, 16)}`
      if (!reserved.has(alias.toLowerCase())) break
    }
    reserved.add(alias.toLowerCase())
    aliases.set(name, alias)
    byName.set(alias, definitions.get(name))
  }
  return {
    byName,
    advertise: (name) => aliases.get(name) ?? name,
    // Keep the original searchable when tool discovery is deferred. Only
    // advertise names in this lease, never another session's qualified name.
    describe: (name, description) =>
      aliases.has(name) ? `DSH tool ${JSON.stringify(name)}. ${description ?? ''}` : description,
  }
}
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import { RUN_CODE_NAME, TOOL_ABORTED_BEFORE_DISPATCH, ToolBatchExecutionError, ToolRegistryUnavailableError, } from '@deepseek-ai/dsh-tools';
import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline';
import { currentTool } from "./current-tool.js";
import { dshPatchSyntaxError, hasDynamicToolHost } from "./native-file-routing.js";
import { nativeFileToolNames } from "../../contract/delegation.js";
import { ToolDirectoryOwner } from "./tool-directory-owner.js";
import { Server } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { AcpHostSettlementError } from "../../runtime/session/mcp-lease.js";
import { bridgeToolIdentity } from "./bridge-tool-identity.js";
import { withDshTeamPermissionPresentation } from "../../domain/policy/permissions.js";
import { isAntigravityInteractionCall, antigravityPresentationTool, antigravityToolIdentity, } from "../../agents/antigravity.js";
import { codeBuddyConflictsWithTool, codeBuddyDeferredInput, exactCodeBuddyDeferredArguments, } from "../../agents/codebuddy.js";
import { codexConflictsWithTool, exactCodexMcpArguments } from "../../agents/codex.js";
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import { toolFilesRecord } from "../../contract/tool-files.js";
import { confirmedToolFiles } from "./tool-files.js";
import { hostProgramCalls, ProgramCallReceipts } from "./program-call-receipts.js";
import { toolContent } from "./tool-content.js";
import { generatedContextBlock } from "../../runtime/text-block-boundary.js";
import { ToolExecutionScheduler } from "./tool-execution-scheduler.js";
import { waitWithin } from "../../runtime/process/timeout.js";
import { performance } from 'node:perf_hooks';
import { normalizeAntigravityPresentation, resolveAntigravityNativeTool } from "./antigravity.js";
import { bridgeDefinitions, bridgeInstructions } from "./bridge-catalog.js";
export { createDshToolBridgeKey } from "./bridge-catalog.js";
import { DEFERRED_WAIT_TEXT, DeferredWaitReceipts } from "./deferred-wait-receipts.js";
import { redactSecretText } from "../../contract/redaction.js";
import { createAcpLogger } from "../../domain/observability/logging.js";
import { uniqueOpenCodeProjectTools } from "../../runtime/process/opencode-project-permissions.js";
import { toolDiscoveryInstructions } from "../../agents/compatibility.js";
const TEAM_TOOLS = [
    'subagent',
    'subagent_fork',
    'subagent_oar',
    'send_message',
    'list_agents',
    'wait_agent',
    'interrupt_agent',
    'team_task_create',
    'team_task_list',
    'team_task_get',
    'team_task_update',
];
const diagnosticTools = new Set(TEAM_TOOLS);
const diagnosticErrorKinds = new Set([
    'ACP_PROTOCOL_ERROR',
    'ACP_RESOURCE_EXHAUSTED',
    'ACP_TIMEOUT',
    'ACP_ABORTED',
    'ACP_STEERING_OUTCOME_UNKNOWN',
    'ACP_TEAM_TOOL_FAILED',
    'TEAM_INVALID_ARGUMENT',
    'TEAM_INVALID_TARGET',
    'TEAM_SELF_MESSAGE',
    'TEAM_MAILBOX_FULL',
    'UNKNOWN_TOOL',
    'INVALID_ARGS',
    'TOOL_TIMEOUT',
]);
function diagnosticTool(name) {
    return diagnosticTools.has(name) ? name : 'other';
}
function diagnosticErrorKind(error, trace) {
    try {
        if (typeof error !== 'object' || error === null || !('code' in error))
            return undefined;
        const code = error.code;
        return typeof code === 'string' && diagnosticErrorKinds.has(code)
            ? code
            : undefined;
    }
    catch {
        trace?.noteFailure();
        return undefined;
    }
}
function diagnosticInboxCounts(agent) {
    try {
        const sourceCounts = (messages) => {
            const counts = { user: 0, 'team-message': 0, system: 0, other: 0 };
            for (const message of messages) {
                const kind = message.source?.kind;
                // Keep the diagnostic wire bucket stable across the Host's mailbox → inbox migration.
                if (isPendingPeerMessage(message))
                    counts['team-message'] += 1;
                else if (kind === 'user' || kind === 'system')
                    counts[kind] += 1;
                else
                    counts.other += 1;
            }
            return counts;
        };
        const nextStep = agent.inbox.nextStep;
        const nextTurn = agent.inbox.nextTurn;
        const nextStepSources = sourceCounts(nextStep);
        const nextTurnSources = sourceCounts(nextTurn);
        return {
            nextStepCount: nextStep.length,
            nextTurnCount: nextTurn.length,
            nextStepTeamMessageCount: nextStepSources['team-message'],
            nextTurnTeamMessageCount: nextTurnSources['team-message'],
            nextStepSourceCounts: nextStepSources,
            nextTurnSourceCounts: nextTurnSources,
        };
    }
    catch {
        return undefined;
    }
}
function hasSourceKind(value, kind) {
    if (typeof value !== 'object' || value === null || !('source' in value))
        return false;
    const source = value.source;
    return typeof source === 'object' && source !== null && 'kind' in source && source.kind === kind;
}
/** Current Agent inbox relay attribution, plus already persisted Team mailbox messages. */
function isPendingPeerMessage(value) {
    if (hasSourceKind(value, 'team-message'))
        return true;
    if (!hasSourceKind(value, 'agent-message'))
        return false;
    const source = value.source;
    return source.form === 'relay' && typeof source.senderSessionId === 'string' && source.senderSessionId.length > 0;
}
function toolErrorInfoCode(error) {
    try {
        if (typeof error !== 'object' || error === null || !('info' in error))
            return undefined;
        const info = error.info;
        return typeof info === 'object' && info !== null && 'code' in info
            ? info.code
            : undefined;
    }
    catch {
        return undefined;
    }
}
function feedbackMessageKey(value) {
    if (typeof value !== 'object' || value === null || !('id' in value))
        return undefined;
    const message = value;
    if (typeof message.id !== 'string' || message.id.length === 0)
        return undefined;
    try {
        const stable = (item) => {
            if (Array.isArray(item))
                return item.map(stable);
            if (item === null || typeof item !== 'object')
                return item;
            return Object.fromEntries(Object.entries(item)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([key, entry]) => [key, stable(entry)]));
        };
        return JSON.stringify(stable({ id: message.id, source: message.source, content: message.content }));
    }
    catch {
        return undefined;
    }
}
function canonicalJson(value) {
    const ancestors = new WeakSet();
    const normalize = (item) => {
        if (item === null || typeof item === 'string' || typeof item === 'boolean')
            return item;
        if (typeof item === 'number' && Number.isFinite(item))
            return item;
        if (typeof item !== 'object')
            throw new TypeError('non-JSON value');
        if (ancestors.has(item))
            throw new TypeError('cyclic value');
        ancestors.add(item);
        try {
            if (Array.isArray(item)) {
                const output = [];
                for (let index = 0; index < item.length; index++) {
                    if (!Object.hasOwn(item, index))
                        throw new TypeError('sparse array');
                    output.push(normalize(item[index]));
                }
                return output;
            }
            const prototype = Reflect.getPrototypeOf(item);
            if (prototype !== Object.prototype && prototype !== null)
                throw new TypeError('non-plain object');
            const output = Object.create(null);
            for (const key of Object.keys(item).sort())
                output[key] = normalize(item[key]);
            return output;
        }
        finally {
            ancestors.delete(item);
        }
    };
    try {
        const json = JSON.stringify(normalize(value));
        return typeof json === 'string' ? json : undefined;
    }
    catch {
        return undefined;
    }
}
function digest(value) {
    const json = canonicalJson(value);
    return json === undefined ? undefined : createHash('sha256').update(json, 'utf8').digest('hex');
}
/** Capture immutable continuity evidence only when an inject failure needs retention. */
function feedbackContinuityOf(sessionValue, eventCount) {
    if (eventCount === undefined || typeof sessionValue !== 'object' || sessionValue === null)
        return undefined;
    try {
        const session = sessionValue;
        if (typeof session.id !== 'string' ||
            session.id.length === 0 ||
            session.header?.id !== session.id ||
            typeof session.seq !== 'number' ||
            !Number.isSafeInteger(session.seq) ||
            session.seq < eventCount ||
            typeof session.snapshotEvents !== 'function')
            return undefined;
        const headerDigest = digest(session.header);
        if (headerDigest === undefined)
            return undefined;
        const prefix = session.snapshotEvents.call(sessionValue, 0, eventCount);
        if (!Array.isArray(prefix) || prefix.length !== eventCount)
            return undefined;
        for (let index = 0; index < prefix.length; index++) {
            const event = prefix[index];
            if (typeof event !== 'object' || event === null || !('seq' in event) || event.seq !== index)
                return undefined;
        }
        let lastUserMessage;
        for (const event of prefix) {
            if (typeof event !== 'object' || event === null || !('type' in event) || event.type !== 'user/message')
                continue;
            if (!('data' in event) || typeof event.data !== 'object' || event.data === null || !('id' in event.data))
                return undefined;
            const id = event.data.id;
            if (typeof id !== 'string' || id.length === 0 || !('seq' in event) || !Number.isSafeInteger(event.seq))
                return undefined;
            lastUserMessage = { id, seq: event.seq };
        }
        if (lastUserMessage === undefined)
            return undefined;
        const prefixDigest = digest(prefix);
        if (prefixDigest === undefined)
            return undefined;
        return {
            sessionId: session.id,
            eventCount,
            headerDigest,
            prefixDigest,
            lastUserMessage,
        };
    }
    catch {
        return undefined;
    }
}
function matchesFeedbackContinuity(session, expected) {
    if (expected === undefined)
        return false;
    const actual = feedbackContinuityOf(session, expected.eventCount);
    return (actual !== undefined &&
        actual.sessionId === expected.sessionId &&
        actual.eventCount === expected.eventCount &&
        actual.headerDigest === expected.headerDigest &&
        actual.prefixDigest === expected.prefixDigest &&
        actual.lastUserMessage.id === expected.lastUserMessage.id &&
        actual.lastUserMessage.seq === expected.lastUserMessage.seq);
}
function eventContainsFeedback(event, key) {
    if (typeof event !== 'object' || event === null || !('type' in event) || !('data' in event))
        return false;
    const entry = event;
    if (entry.type === 'user/message')
        return feedbackMessageKey(entry.data) === key;
    if (entry.type !== 'agent/inbox/spliced' || typeof entry.data !== 'object' || entry.data === null)
        return false;
    const inserted = entry.data.inserted;
    return Array.isArray(inserted) && inserted.some((message) => feedbackMessageKey(message) === key);
}
function inboxContainsFeedback(agent, key) {
    try {
        return [...agent.inbox.nextStep, ...agent.inbox.nextTurn].some((message) => feedbackMessageKey(message) === key);
    }
    catch {
        return undefined;
    }
}
function feedbackBoundary(agent, context) {
    const key = feedbackMessageKey(context);
    if (key !== undefined && inboxContainsFeedback(agent, key) === true)
        return { existingAccepted: true };
    try {
        const eventCount = agent.session.seq;
        if (typeof eventCount === 'number' && Number.isSafeInteger(eventCount) && eventCount >= 0)
            return { eventCount, existingAccepted: false };
    }
    catch {
        /* An unavailable sequence boundary makes missing acceptance unprovable. */
    }
    return { existingAccepted: false };
}
function observeFeedbackAcceptance(agent, context, boundary) {
    const key = feedbackMessageKey(context);
    if (key === undefined)
        return 'unknown';
    if (inboxContainsFeedback(agent, key) === true)
        return 'accepted';
    if (boundary.eventCount === undefined)
        return 'unknown';
    try {
        const session = agent.session;
        const currentSeq = session.seq;
        if (typeof currentSeq !== 'number' ||
            !Number.isSafeInteger(currentSeq) ||
            currentSeq < boundary.eventCount ||
            session.snapshotEvents === undefined)
            return 'unknown';
        const delta = session.snapshotEvents.call(agent.session, boundary.eventCount, currentSeq);
        if (!Array.isArray(delta) || delta.length !== currentSeq - boundary.eventCount)
            return 'unknown';
        if (delta.some((event) => eventContainsFeedback(event, key)))
            return 'accepted';
        return 'missing';
    }
    catch {
        return 'unknown';
    }
}
const TOOL_FAILURE_DETAIL_MAX = 1_000;
/** Report a batch failure by its cause; the wrapper message alone cannot be diagnosed. */
function toolFailureText(error) {
    if (!(error instanceof Error))
        return 'ACP_TEAM_TOOL_FAILED';
    const safe = (value) => redactSecretText(value)
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
        .slice(0, TOOL_FAILURE_DETAIL_MAX);
    if (!(error instanceof ToolBatchExecutionError))
        return safe(error.message);
    const cause = error.cause;
    const detail = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
    return safe(detail.length === 0 ? error.message : `${error.message}: ${detail}`);
}
/** Publish current root entries from the model request. A production lease borrows the Host step. */
export async function createDshToolBridge(ctx, sessionId, capabilities, wireProfile, schemas, readAdmission, reviewIntents, readNativeFileTools, readOpenCodeProjectTools) {
    const trace = ctx.get('acpLiveDiagnostics', false);
    const liveDiagnosticTraceEnabled = () => trace?.enabled() === true;
    const liveDiagnosticId = (kind, value) => trace?.id(kind, value);
    const liveDiagnosticFingerprint = (kind, value) => trace?.fingerprint(kind, value);
    const collectLiveDiagnostic = (factory) => trace?.collect(factory);
    const emitLiveDiagnostic = (event) => trace?.emit(event);
    const agents = ctx.get('agents', false);
    const bridge = bridgeDefinitions(ctx, sessionId, schemas, readAdmission, readNativeFileTools, readOpenCodeProjectTools);
    if (bridge === undefined || agents === undefined)
        return undefined;
    const { tools, agent, teamContext, definitions, visible } = bridge;
    const hasTeams = teamContext !== undefined;
    const lifetime = new AbortController();
    // OpenCode grants the MCP action by name before DSH resolves the target for each call.
    const localProjectTools = bridge.readProjectTools().filter((name) => {
        const tool = definitions.get(name);
        return tool && !hasDynamicToolHost(tool);
    });
    const projectGrants = uniqueOpenCodeProjectTools(localProjectTools, definitions);
    const directory = new ToolDirectoryOwner({
        agent,
        tools,
        definitions,
        lifetime: lifetime.signal,
        ...(projectGrants.size > 0 && {
            isProjectGrantWithdrawn: (name) => projectGrants.has(name) && !bridge.readProjectTools().includes(name),
        }),
        ...(readNativeFileTools && {
            isRoutedToAgent: (definition) => {
                const name = nativeFileToolNames.find((candidate) => candidate === definition.name);
                return (name !== undefined && readNativeFileTools()?.includes(name) === true && bridge.readRoutes([name]).has(name));
            },
        }),
        ...(readAdmission === undefined ? {} : { readAdmission }),
        // Cordis service lookup proxies do not establish actual owner identity.
        isConnectionAvailable: () => ctx.get('tools', false) !== undefined &&
            ctx.get('agents', false)?.get(sessionId) === agent &&
            (teamContext?.isLive() ?? true),
    });
    const programCallReceipts = new ProgramCallReceipts();
    const deferredWaitReceipts = new DeferredWaitReceipts(sessionId);
    const identifiedWaitCalls = new Set();
    const waitCallsWithOtherContent = new Set();
    const diagnosticLeaseId = liveDiagnosticTraceEnabled()
        ? (liveDiagnosticId('mcp-lease', randomUUID()) ?? 'unavailable')
        : undefined;
    let leasePromptOrdinal = 0;
    let adapterPromptOrdinal;
    let onTeamReport;
    let onTurnConcluded;
    let onSuccessfulToolResult;
    let promptExecution;
    const drainingPrompts = new Set();
    const pendingFeedback = new Map();
    let feedbackIdentity = 0;
    let seenRequestIds = liveDiagnosticTraceEnabled() ? new Set() : undefined;
    let requestHistoryTruncated = false;
    let previousArgsByTool = liveDiagnosticTraceEnabled()
        ? new Map()
        : undefined;
    const pendingFeedbackKey = (context) => {
        const key = feedbackMessageKey(context);
        return key === undefined ? `local-feedback-${++feedbackIdentity}` : key;
    };
    const rememberPendingFeedback = (context, scope, boundary) => {
        const key = pendingFeedbackKey(context);
        if (!pendingFeedback.has(key))
            pendingFeedback.set(key, {
                context,
                scope,
                key,
                boundary,
                baselineSession: agent.session,
                continuity: feedbackContinuityOf(agent.session, boundary.eventCount),
            });
        scope.feedbackCommitFailed = true;
        scope.accepting = false;
    };
    const injectFeedback = (context, scope) => {
        const firstBoundary = feedbackBoundary(agent, context);
        if (firstBoundary.existingAccepted)
            return;
        try {
            agent.inject(context);
            return;
        }
        catch {
            const afterFirst = observeFeedbackAcceptance(agent, context, firstBoundary);
            if (afterFirst === 'accepted')
                return;
            if (afterFirst !== 'missing') {
                rememberPendingFeedback(context, scope, firstBoundary);
                return;
            }
        }
        const retryBoundary = feedbackBoundary(agent, context);
        if (retryBoundary.existingAccepted)
            return;
        if (retryBoundary.eventCount === undefined) {
            rememberPendingFeedback(context, scope, retryBoundary);
            return;
        }
        try {
            agent.inject(context);
            return;
        }
        catch {
            if (observeFeedbackAcceptance(agent, context, retryBoundary) !== 'accepted')
                rememberPendingFeedback(context, scope, firstBoundary);
        }
    };
    const nonce = randomBytes(8).toString('hex');
    const serverName = wireProfile === 'devin' ? 'dsh' : `dshteam_${nonce}`;
    const path = `/${randomBytes(32).toString('hex')}`;
    // The connection owns caller identity. Keep native tool names intact so
    // upstream prompts, descriptions and plugin instructions share one contract.
    const wire = teamMcpNames(serverName, definitions);
    const scopedInstructions = bridgeInstructions(definitions) +
        (bridge.routed.size === 0
            ? ''
            : ` For this workspace, the user selected Agent-native file operations for ${[...bridge.routed].sort().join(', ')}. Use an available native equivalent under its existing permissions. Respect explicit approval requirements and report unavailable operations.`);
    const presented = new Map();
    const { identityOf, definitionOf, elicitationTarget, inspectPermission } = bridgeToolIdentity(wireProfile, serverName, wire.byName, directory);
    const sessions = new Set();
    const calls = new Set();
    const waitForAcceptedCalls = async () => {
        while (calls.size > 0)
            await Promise.allSettled([...calls]);
    };
    // MCP GET streams can stay open indefinitely. Only admitted POST response
    // tails carry a request result that must drain before transport disposal.
    const responseTails = new Set();
    const executionScheduler = new ToolExecutionScheduler();
    // Legacy cancellation is a separate stateless HTTP request handled by another Server instance.
    // Keep only active lease-local calls here so that notification can reach the executing request.
    const activeCalls = new Map();
    // Accepted calls by tool, so withdrawing one tool cancels its own work and nothing else.
    const callsByTool = new Map();
    // A replacement withdraws and republishes a name in one synchronous burst;
    // judge after it settles. A name still absent then was revoked (restricted,
    // or its provider removed) and its accepted calls must not keep running.
    const cancelWithdrawnToolCalls = () => {
        queueMicrotask(() => {
            if (lifetime.signal.aborted)
                return;
            for (const [name, running] of callsByTool) {
                try {
                    if (tools.get(name, agent) !== undefined)
                        continue;
                }
                catch (error) {
                    // Root removal retires the directory, but the Host keeps an accepted batch's root.
                    if (error instanceof ToolRegistryUnavailableError)
                        return;
                    throw error;
                }
                for (const cancellation of running)
                    cancellation.abort(new Error('DSH tool withdrawn'));
            }
        });
    };
    let retirePipelineConsumer;
    let pipelineOwnerClosing = false;
    let pipeline;
    const pipelineOwner = await ctx.inject(['tools'], (child) => {
        pipeline = new ToolExecutionPipeline(child, {
            get: (name, scope, step) => {
                const tool = currentTool(tools, name, scope);
                return tool && (step === undefined || step.declares(tool)) ? tool : undefined;
            },
        });
        child.effect(() => async () => {
            pipelineOwnerClosing = true;
            lifetime.abort(new Error('DSH tools provider unloaded'));
            try {
                await retirePipelineConsumer?.();
            }
            finally {
                // Transport grace is not a bound on accepted native execution. Keep
                // this actual tools consumer alive through result/feedback settlement.
                await waitForAcceptedCalls();
            }
        });
    });
    const executionPipeline = pipeline;
    if (executionPipeline === undefined || pipelineOwnerClosing) {
        await pipelineOwner.dispose();
        return undefined;
    }
    const http = createServer((request, response) => {
        if (!directory.isLive(false) ||
            request.url !== path ||
            request.headers.origin !== undefined ||
            request.headers.host !== `127.0.0.1:${port}`) {
            response.writeHead(403).end();
            return;
        }
        if (request.method === 'POST') {
            let resolve;
            const tail = new Promise((done) => {
                resolve = done;
            });
            responseTails.add(tail);
            const settled = () => {
                response.off('finish', settled);
                response.off('close', settled);
                responseTails.delete(tail);
                resolve();
            };
            response.once('finish', settled);
            response.once('close', settled);
        }
        const server = new Server({ name: 'DSH tools', version: '1.0.0' }, {
            capabilities: { tools: {} },
            instructions: scopedInstructions,
        });
        sessions.add(server);
        server.setNotificationHandler('notifications/cancelled', async (notification) => {
            const requestId = notification.params.requestId;
            if (requestId !== undefined)
                activeCalls.get(requestId)?.abort();
        });
        server.setRequestHandler('tools/list', async () => {
            const tools = [...definitions]
                .filter(([, definition]) => directory.isDefinitionLive(definition, false))
                .map(([name]) => ({
                name: wire.advertise(name),
                description: wire.describe(name, visible.get(name).description),
                inputSchema: {
                    ...visible.get(name).parameters,
                    type: 'object',
                },
            }));
            if (liveDiagnosticTraceEnabled()) {
                collectLiveDiagnostic(() => emitLiveDiagnostic({
                    type: 'mcp/tools/list',
                    sessionId: liveDiagnosticId('dsh-session', sessionId) ?? 'unavailable',
                    leaseId: diagnosticLeaseId ?? 'unavailable',
                    toolCount: tools.length,
                    catalogBytes: Buffer.byteLength(JSON.stringify(tools)),
                }));
            }
            return { tools };
        });
        server.setRequestHandler('tools/call', async (request, context) => {
            const requestId = context.mcpReq.id;
            const requestedTool = wire.byName.get(request.params.name);
            let diagnosticHandlerBase;
            if (requestId === undefined)
                return { isError: true, content: [{ type: 'text', text: 'ACP_TEAM_REQUEST_ID_MISSING' }] };
            if (activeCalls.has(requestId)) {
                if (liveDiagnosticTraceEnabled()) {
                    emitLiveDiagnostic({
                        type: 'mcp/tool/rejected',
                        sessionId: liveDiagnosticId('dsh-session', sessionId) ?? 'unavailable',
                        leaseId: diagnosticLeaseId ?? 'unavailable',
                        leasePromptOrdinal,
                        mcpRequestId: liveDiagnosticId('mcp-request', requestId) ?? 'unavailable',
                        tool: diagnosticTool(request.params.name),
                        argsHmac: 'unavailable',
                        argsBytes: null,
                        argsFingerprintComplete: false,
                        inboxCountStatus: 'unavailable',
                        mcpRequestIdScope: 'lease-local',
                        mcpRequestHistoryTruncated: requestHistoryTruncated,
                        sameArgsAsPreviousToolCall: 'unavailable',
                        idReusedWithinLease: true,
                        transportRetryRelation: 'unavailable',
                        rejectionReason: 'request-id-collision',
                    });
                }
                return {
                    isError: true,
                    content: [{ type: 'text', text: 'ACP_TEAM_REQUEST_ID_COLLISION' }],
                };
            }
            const cancellation = new AbortController();
            activeCalls.set(requestId, cancellation);
            const callPrompt = promptExecution;
            if (callPrompt === undefined || !callPrompt.accepting) {
                activeCalls.delete(requestId);
                return { isError: true, content: [{ type: 'text', text: 'ACP_TEAM_PROMPT_INACTIVE' }] };
            }
            const callAdmission = readAdmission?.(agent);
            const sameAdmission = () => readAdmission === undefined || (readAdmission(agent) === callAdmission && callAdmission?.isActive() === true);
            const callRecord = {};
            callPrompt.calls.add(callRecord);
            const call = (async () => {
                const definition = requestedTool;
                if (!directory.isLive() || !sameAdmission() || directory.prompt === undefined || directory.prompt.aborted)
                    throw new Error('ACP_TEAM_PROMPT_INACTIVE');
                if (definition === undefined || !directory.isDefinitionLive(definition))
                    throw new Error('ACP_TEAM_TOOL_UNAVAILABLE');
                const running = callsByTool.get(definition.name) ?? new Set();
                callsByTool.set(definition.name, running.add(cancellation));
                const args = request.params.arguments ?? {};
                const membership = definition.name === 'send_message' ? teamContext?.membership() : undefined;
                const membershipRole = membership?.role;
                const membershipId = membership?.id;
                const membershipRoot = membership?.root;
                const executedPrompt = directory.prompt;
                const executedGeneration = directory.generation;
                const hostCallId = `acp-team-${randomUUID()}`;
                const dispatchSignal = AbortSignal.any([
                    lifetime.signal,
                    executedPrompt,
                    callPrompt.queueAbort.signal,
                    context.mcpReq.signal,
                    cancellation.signal,
                ]);
                const bodySignal = AbortSignal.any([
                    lifetime.signal,
                    ...(callPrompt.bodySignal === undefined ? [] : [callPrompt.bodySignal]),
                    context.mcpReq.signal,
                    cancellation.signal,
                ]);
                let releaseExecution;
                try {
                    const diagnosticEnabled = liveDiagnosticTraceEnabled();
                    const diagnosticSessionId = diagnosticEnabled
                        ? (liveDiagnosticId('dsh-session', sessionId) ?? 'unavailable')
                        : 'unavailable';
                    const diagnosticMcpRequestId = diagnosticEnabled
                        ? (liveDiagnosticId('mcp-request', requestId) ?? 'unavailable')
                        : 'unavailable';
                    const diagnosticHostCallId = diagnosticEnabled
                        ? (liveDiagnosticId('host-call', hostCallId) ?? 'unavailable')
                        : 'unavailable';
                    const diagnosticArgs = diagnosticEnabled ? liveDiagnosticFingerprint('mcp-tool-arguments', args) : undefined;
                    const rawMessage = diagnosticEnabled && definition.name === 'send_message'
                        ? collectLiveDiagnostic(() => args.message)
                        : undefined;
                    const diagnosticBody = diagnosticEnabled && typeof rawMessage === 'string'
                        ? liveDiagnosticFingerprint('team-message-body', rawMessage)
                        : undefined;
                    const idReusedWithinLease = diagnosticEnabled && !requestHistoryTruncated ? (seenRequestIds?.has(requestId) ?? false) : undefined;
                    if (diagnosticEnabled) {
                        seenRequestIds ??= new Set();
                        seenRequestIds.add(requestId);
                        if (seenRequestIds.size > 4096) {
                            const first = seenRequestIds.values().next().value;
                            if (first !== undefined)
                                seenRequestIds.delete(first);
                            requestHistoryTruncated = true;
                        }
                    }
                    if (diagnosticEnabled)
                        previousArgsByTool ??= new Map();
                    const argsFingerprint = diagnosticArgs?.complete === true && /^h:[a-f0-9]{24}$/.test(diagnosticArgs.hmac)
                        ? diagnosticArgs.hmac
                        : undefined;
                    const previousFingerprint = previousArgsByTool?.get(definition.name);
                    const sameArgsAsPreviousToolCall = argsFingerprint === undefined
                        ? 'unavailable'
                        : previousFingerprint === undefined
                            ? 'unavailable'
                            : previousFingerprint === argsFingerprint
                                ? 'same'
                                : 'different';
                    if (diagnosticEnabled)
                        previousArgsByTool?.set(definition.name, argsFingerprint);
                    let diagnosticTargetRole;
                    if (diagnosticEnabled && definition.name === 'send_message') {
                        try {
                            diagnosticTargetRole = teamContext?.isLeadReference(args.agent) === true ? 'lead' : 'unknown';
                        }
                        catch {
                            diagnosticTargetRole = 'unknown';
                        }
                    }
                    releaseExecution = await executionScheduler.acquire(() => executionPipeline.executionMode({
                        callId: hostCallId,
                        name: definition.name,
                        arguments: args,
                        agent,
                        ...(callAdmission === undefined ? {} : { toolStep: callAdmission.toolStep }),
                        signal: dispatchSignal,
                    }).kind, dispatchSignal);
                    if (releaseExecution === undefined ||
                        dispatchSignal.aborted ||
                        !callPrompt.accepting ||
                        directory.prompt !== executedPrompt ||
                        directory.generation !== executedGeneration ||
                        !sameAdmission() ||
                        !directory.isLive()) {
                        // The request was admitted to this prompt but never crossed the
                        // Host ToolRuntime boundary. A natural terminal must report this
                        // known non-execution rather than treating it as settled success.
                        callRecord.abortedBeforeDispatch = true;
                        throw new Error('ACP_TEAM_PROMPT_INACTIVE');
                    }
                    if (!directory.isDefinitionLive(definition)) {
                        // Replaced or revoked while queued: a known non-execution of this tool only.
                        callRecord.abortedBeforeDispatch = true;
                        throw new Error('ACP_TEAM_TOOL_UNAVAILABLE');
                    }
                    const inboxCounts = diagnosticEnabled ? diagnosticInboxCounts(agent) : undefined;
                    const diagnosticBase = diagnosticEnabled && diagnosticLeaseId !== undefined && diagnosticArgs !== undefined
                        ? {
                            sessionId: diagnosticSessionId,
                            leaseId: diagnosticLeaseId,
                            leasePromptOrdinal,
                            ...(adapterPromptOrdinal === undefined ? {} : { adapterPromptOrdinal }),
                            mcpRequestId: diagnosticMcpRequestId,
                            hostCallId: diagnosticHostCallId,
                            tool: diagnosticTool(definition.name),
                            ...(diagnosticTargetRole === undefined ? {} : { targetRole: diagnosticTargetRole }),
                            argsHmac: diagnosticArgs.hmac,
                            argsBytes: diagnosticArgs.bytes,
                            argsFingerprintComplete: diagnosticArgs.complete,
                            ...(diagnosticBody === undefined
                                ? {}
                                : {
                                    bodyHmac: diagnosticBody.hmac,
                                    bodyBytes: diagnosticBody.bytes,
                                    bodyFingerprintComplete: diagnosticBody.complete,
                                }),
                            ...(inboxCounts ?? {}),
                            inboxCountStatus: inboxCounts === undefined ? 'unavailable' : 'available',
                            inboxSnapshotStage: inboxCounts === undefined ? 'unavailable' : 'before-host-call',
                            mcpRequestIdScope: 'lease-local',
                            mcpRequestIdStatus: 'available',
                            modelToolCallIdStatus: 'unavailable',
                            clientReceiptStatus: 'unavailable',
                            transportRetryRelation: 'unavailable',
                            ...(idReusedWithinLease === undefined ? {} : { idReusedWithinLease }),
                            mcpRequestHistoryTruncated: requestHistoryTruncated,
                            sameArgsAsPreviousToolCall,
                        }
                        : undefined;
                    if (diagnosticBase !== undefined)
                        diagnosticHandlerBase = diagnosticBase;
                    const queuedTeamMessage = definition.name === 'wait_agent' && agent.inbox.nextStep.some(isPendingPeerMessage);
                    if (queuedTeamMessage) {
                        if (callPrompt.handoff !== 'concluded')
                            callPrompt.handoff = 'yield';
                        const text = DEFERRED_WAIT_TEXT;
                        if (diagnosticEnabled && diagnosticBase !== undefined) {
                            // This is an MCP-level deferred error, not a Host call; omit hostCallId and host-execute events.
                            const { hostCallId: notExecutedHostCall, ...withoutHostCall } = diagnosticBase;
                            void notExecutedHostCall;
                            const queuedCounts = collectLiveDiagnostic(() => diagnosticInboxCounts(agent));
                            emitLiveDiagnostic({
                                type: 'mcp-handler/returned',
                                ...withoutHostCall,
                                ...(queuedCounts ?? {}),
                                inboxCountStatus: queuedCounts === undefined ? 'unavailable' : 'available',
                                inboxSnapshotStage: queuedCounts === undefined ? 'unavailable' : 'before-host-call',
                                resultStatus: 'error',
                                handlerIsError: true,
                            });
                        }
                        const receipt = wireProfile === 'codex' ? deferredWaitReceipts.issue() : undefined;
                        return {
                            isError: true,
                            content: [{ type: 'text', text }],
                            ...(receipt === undefined ? {} : { _meta: receipt }),
                        };
                    }
                    const dispatchStartedAt = performance.now();
                    let cancellationObserved = false;
                    const onDispatchAbort = () => {
                        if (!diagnosticEnabled || diagnosticBase === undefined || cancellationObserved)
                            return;
                        cancellationObserved = true;
                        emitLiveDiagnostic({
                            type: 'mcp/tool/cancelled',
                            ...diagnosticBase,
                            durationMs: Math.max(0, Math.round(performance.now() - dispatchStartedAt)),
                            resultStatus: 'cancelled',
                        });
                    };
                    if (diagnosticEnabled && diagnosticBase !== undefined) {
                        emitLiveDiagnostic({ type: 'host-execute/start', ...diagnosticBase });
                        bodySignal.addEventListener('abort', onDispatchAbort, { once: true });
                        if (bodySignal.aborted)
                            onDispatchAbort();
                    }
                    // Only the Host program scope can produce DSH PTC child events.
                    const programStart = definition.name === RUN_CODE_NAME && callAdmission ? agent.session.seq : undefined;
                    let result;
                    let batch;
                    try {
                        const recordSpawn = definition.name === 'subagent' && callAdmission
                            ? reviewIntents?.spawnResult(agent.session, callAdmission.turn, agent.session.seq, args.prompt)
                            : undefined;
                        batch = await agents.withInitiator(agent, () => tools.execute({
                            calls: [
                                {
                                    type: 'tool-call',
                                    id: hostCallId,
                                    name: definition.name,
                                    arguments: JSON.stringify(args),
                                },
                            ],
                            agent,
                            ...(callAdmission === undefined ? {} : { toolStep: callAdmission.toolStep }),
                            signal: bodySignal,
                        }));
                        if (batch.results.length !== 1 || batch.results[0]?.callId !== hostCallId) {
                            throw new ToolBatchExecutionError(new Error('ACP_HOST_TOOL_RESULT_MISMATCH'), batch);
                        }
                        result = batch.results[0].result;
                        if (!result.isError && !bodySignal.aborted && sameAdmission() && directory.isDefinitionLive(definition))
                            recordSpawn?.(result.meta);
                        if (toolErrorInfoCode(result.error) === TOOL_ABORTED_BEFORE_DISPATCH)
                            callRecord.abortedBeforeDispatch = true;
                        if (diagnosticEnabled && diagnosticBase !== undefined) {
                            const diagnosticOutcome = collectLiveDiagnostic(() => ({
                                hostResultIsError: result.isError === true,
                                errorKind: diagnosticErrorKind(result.error, trace),
                            }));
                            emitLiveDiagnostic({
                                type: 'host-execute/settled',
                                ...diagnosticBase,
                                durationMs: Math.max(0, Math.round(performance.now() - dispatchStartedAt)),
                                ...(diagnosticOutcome === undefined
                                    ? { resultStatus: 'unknown' }
                                    : {
                                        resultStatus: diagnosticOutcome.hostResultIsError ? 'error' : 'success',
                                        hostResultIsError: diagnosticOutcome.hostResultIsError,
                                        ...(diagnosticOutcome.errorKind === undefined ? {} : { errorKind: diagnosticOutcome.errorKind }),
                                    }),
                            });
                        }
                    }
                    catch (error) {
                        if (error instanceof ToolBatchExecutionError) {
                            // The wrapper's message is fixed; only its cause names the failure.
                            try {
                                if (ctx.logger !== undefined)
                                    createAcpLogger(ctx.logger).warn(`dsh-acp: ${toolFailureText(error)}`, {
                                        dshSessionId: sessionId,
                                        operation: 'tool-execute',
                                        result: 'batch-failed',
                                    });
                            }
                            catch {
                                // Logging cannot change the settlement of an accepted call.
                            }
                            for (const context of error.partial.additionalContexts)
                                injectFeedback(context, callPrompt);
                            callPrompt.batchFailed = true;
                            callPrompt.accepting = false;
                            callPrompt.queueAbort.abort(error);
                        }
                        if (diagnosticEnabled && diagnosticBase !== undefined) {
                            const errorKind = collectLiveDiagnostic(() => diagnosticErrorKind(error, trace));
                            emitLiveDiagnostic({
                                type: 'host-execute/settled',
                                ...diagnosticBase,
                                durationMs: Math.max(0, Math.round(performance.now() - dispatchStartedAt)),
                                resultStatus: 'error',
                                ...(errorKind === undefined ? {} : { errorKind }),
                            });
                        }
                        throw error;
                    }
                    finally {
                        bodySignal.removeEventListener('abort', onDispatchAbort);
                    }
                    const additionalContexts = batch.additionalContexts;
                    for (const context of additionalContexts)
                        injectFeedback(context, callPrompt);
                    if (callPrompt.feedbackCommitFailed)
                        throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                            remoteOutcomeKnown: callPrompt.remoteOutcomeKnown,
                        });
                    const content = await toolContent(result.content, bodySignal, capabilities?.promptCapabilities?.image === true, ctx.get('attachments', false));
                    if (result.isError !== true &&
                        executedPrompt !== undefined &&
                        !executedPrompt.aborted &&
                        !bodySignal.aborted &&
                        !context.mcpReq.signal.aborted &&
                        !cancellation.signal.aborted &&
                        directory.prompt === executedPrompt &&
                        directory.generation === executedGeneration &&
                        sameAdmission() &&
                        directory.isLive())
                        onSuccessfulToolResult?.();
                    const currentMembership = teamContext?.membership();
                    if (definition.name === 'send_message' &&
                        teamContext?.isLeadReference(args.agent) === true &&
                        typeof args.message === 'string' &&
                        args.message.trim().length > 0 &&
                        result.isError !== true &&
                        membershipRole === 'teammate' &&
                        currentMembership?.role === 'teammate' &&
                        currentMembership.id === membershipId &&
                        currentMembership.root === membershipRoot &&
                        executedPrompt !== undefined &&
                        !executedPrompt.aborted &&
                        !context.mcpReq.signal.aborted &&
                        !cancellation.signal.aborted &&
                        directory.prompt === executedPrompt &&
                        directory.generation === executedGeneration &&
                        sameAdmission() &&
                        directory.isLive()) {
                        onTeamReport?.();
                    }
                    if (result.isError !== true &&
                        batch.concluded &&
                        executedPrompt !== undefined &&
                        !executedPrompt.aborted &&
                        !context.mcpReq.signal.aborted &&
                        !cancellation.signal.aborted &&
                        directory.prompt === executedPrompt &&
                        directory.generation === executedGeneration &&
                        sameAdmission() &&
                        directory.isLive())
                        onTurnConcluded?.();
                    // A tool can fold queued input into its result. Read the native inbox at return time,
                    // after async content conversion, and only retract guidance issued by this prompt.
                    const nextStep = agent.inbox.nextStep;
                    const shouldYield = !batch.concluded && callPrompt.handoff !== 'concluded' && nextStep.length > 0;
                    const repeatToolReminderPending = shouldYield &&
                        additionalContexts.some((context) => hasSourceKind(context, 'repeat-tool-reminder') && nextStep.some((message) => message.id === context.id));
                    if (batch.concluded) {
                        callPrompt.handoff = 'concluded';
                        content.push({
                            type: 'text',
                            text: generatedContextBlock('This DSH tool requests the end of the current turn. Finish this ACP response now without further tool calls.'),
                        });
                    }
                    else if (shouldYield) {
                        callPrompt.handoff = 'yield';
                        content.push({
                            type: 'text',
                            text: generatedContextBlock(repeatToolReminderPending
                                ? 'DSH has queued feedback because this tool was repeated. Stop repeating the tool call and end this ACP response now so DSH can deliver the pending feedback. Then continue based on that feedback.'
                                : 'DSH has queued input for your next step. End this ACP response now with a brief progress update, without a final answer; DSH will deliver the pending input and continue the turn.'),
                        });
                    }
                    else if (callPrompt.handoff === 'yield') {
                        callPrompt.handoff = 'none';
                        content.push({
                            type: 'text',
                            text: generatedContextBlock('DSH no longer has queued input for this step. Continue any unfinished work in this ACP response.'),
                        });
                    }
                    if (diagnosticEnabled && diagnosticBase !== undefined)
                        collectLiveDiagnostic(() => {
                            const returnInbox = diagnosticInboxCounts(agent);
                            let repeatReminderContextCount = 0;
                            for (const additionalContext of additionalContexts) {
                                if (hasSourceKind(additionalContext, 'repeat-tool-reminder'))
                                    repeatReminderContextCount += 1;
                            }
                            const handlerIsError = result.isError === true;
                            emitLiveDiagnostic({
                                type: 'mcp-handler/returned',
                                ...diagnosticBase,
                                ...(returnInbox ?? {}),
                                inboxCountStatus: returnInbox === undefined ? 'unavailable' : 'available',
                                inboxSnapshotStage: returnInbox === undefined ? 'unavailable' : 'handler-return',
                                additionalContextsCount: additionalContexts.length,
                                repeatReminderContextCount,
                                pendingYieldAppended: shouldYield && !repeatToolReminderPending,
                                concludesTurnReminderAppended: batch.concluded,
                                durationMs: Math.max(0, Math.round(performance.now() - dispatchStartedAt)),
                                handlerIsError,
                                resultStatus: handlerIsError ? 'error' : 'success',
                            });
                        });
                    // PTC already committed its children to the DSH session. Writing a root
                    // tool/result here would also insert an unmatched tool response into
                    // model history. Send only an opaque receipt, and let the existing
                    // ACP display row own these children if the peer echoes the receipt.
                    const programEvents = programStart === undefined ? undefined : await agent.session.readEvents(programStart).catch(() => undefined);
                    if (callAdmission &&
                        directory.prompt === executedPrompt &&
                        sameAdmission() &&
                        (programEvents || ['write', 'edit', 'apply_patch'].includes(definition.name)) &&
                        !bodySignal.aborted &&
                        directory.isDefinitionLive(definition) &&
                        !hasDynamicToolHost(definition) &&
                        agent.session.header.origin !== 'subagent' &&
                        !agent.session.header.delegationDepth) {
                        try {
                            const workspace = ctx.get('workingDirectory', false)?.get(agent.session);
                            const files = workspace &&
                                confirmedToolFiles(callAdmission.turn, workspace, definition.name, result, hostCallId, programEvents);
                            if (files)
                                appendPluginRecord(agent.session, toolFilesRecord, files);
                        }
                        catch {
                            // A display failure must never invite a retry of a committed write.
                        }
                    }
                    const programMeta = programEvents && directory.prompt === executedPrompt && sameAdmission()
                        ? programCallReceipts.issue(hostCallId, programEvents)
                        : undefined;
                    return { content, isError: result.isError, ...(programMeta && { _meta: programMeta }) };
                }
                finally {
                    releaseExecution?.();
                }
            })();
            callRecord.promise = call;
            calls.add(call);
            try {
                return await call;
            }
            catch (error) {
                if (liveDiagnosticTraceEnabled() && diagnosticHandlerBase !== undefined) {
                    const errorKind = diagnosticErrorKind(error, trace);
                    emitLiveDiagnostic({
                        type: 'mcp-handler/returned',
                        ...diagnosticHandlerBase,
                        resultStatus: 'error',
                        handlerIsError: true,
                        ...(errorKind === undefined ? {} : { errorKind }),
                    });
                }
                return {
                    isError: true,
                    content: [{ type: 'text', text: toolFailureText(error) }],
                };
            }
            finally {
                calls.delete(call);
                callPrompt.calls.delete(callRecord);
                if (activeCalls.get(requestId) === cancellation)
                    activeCalls.delete(requestId);
                callsByTool.get(requestedTool?.name)?.delete(cancellation);
            }
        });
        const transport = new NodeStreamableHTTPServerTransport({ enableJsonResponse: true });
        response.on('close', () => {
            sessions.delete(server);
            void server.close().catch(() => undefined);
        });
        void server
            .connect(transport)
            .then(() => transport.handleRequest(request, response))
            .catch(() => {
            if (!response.headersSent)
                response.writeHead(500).end();
            else
                response.end();
        });
    });
    let port = 0;
    await new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(0, '127.0.0.1', () => {
            http.off('error', reject);
            const address = http.address();
            if (address === null || typeof address === 'string')
                return reject(new Error('ACP_TEAM_LISTEN_FAILED'));
            port = address.port;
            resolve();
        });
    }).catch(async (error) => {
        await pipelineOwner.dispose();
        throw error;
    });
    const url = `http://127.0.0.1:${port}${path}`;
    const servers = capabilities?.mcpCapabilities?.http === true
        ? [{ type: 'http', name: serverName, url, headers: [] }]
        : [
            {
                name: serverName,
                command: process.execPath,
                args: [fileURLToPath(new URL('../../runtime/session/team-mcp-stdio.js', import.meta.url))],
                env: [
                    { name: 'DSH_ACP_TEAM_MCP_URL', value: url },
                    { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
                ],
            },
        ];
    let closing;
    const listeners = [];
    const lease = {
        signal: lifetime.signal,
        ...(projectGrants.size > 0 && {
            openCodeProjectToolNames: () => [...projectGrants].filter((name) => directory.isDefinitionLive(definitions.get(name), false)).map(wire.advertise),
        }),
        needsRefresh: () => {
            if (directory.needsRefresh())
                return true;
            if (readNativeFileTools === undefined)
                return false;
            const current = bridge.readRoutes();
            return current.size !== bridge.routed.size || [...bridge.routed].some((name) => !current.has(name));
        },
        instructions: `Current DSH tools connection: MCP server ${serverName}. ${toolDiscoveryInstructions(wireProfile)} ${scopedInstructions} Keep this address and caller identity within this session.${hasTeams ? ' Agent names resolve within the caller’s subagent tree.' : ''} To yield, give a brief progress update and end your response to receive pending DSH messages.`,
        servers,
        ...(diagnosticLeaseId === undefined ? {} : { diagnosticLeaseId }),
        beginPrompt(signal, reportCallback, promptOrdinal, concludedCallback, bodySignal, successfulToolResultCallback) {
            if ([...drainingPrompts].some((scope) => scope.batchFailed))
                throw new AcpHostSettlementError('ACP_HOST_TOOL_RECONCILIATION_REQUIRED');
            if (promptExecution?.accepting === true || calls.size > 0 || pendingFeedback.size > 0)
                throw new AcpHostSettlementError('ACP_HOST_GENERATION_STILL_ACTIVE');
            directory.beginPrompt(signal);
            onTeamReport = reportCallback;
            onTurnConcluded = concludedCallback;
            onSuccessfulToolResult = successfulToolResultCallback;
            if (liveDiagnosticTraceEnabled())
                leasePromptOrdinal++;
            adapterPromptOrdinal = promptOrdinal;
            presented.clear();
            programCallReceipts.clear();
            deferredWaitReceipts.clear();
            identifiedWaitCalls.clear();
            waitCallsWithOtherContent.clear();
            promptExecution = {
                generation: directory.generation,
                calls: new Set(),
                terminalCalls: new Set(),
                queueAbort: new AbortController(),
                bodySignal: bodySignal ?? signal,
                batchFailed: false,
                feedbackCommitFailed: false,
                accepting: true,
                remoteOutcomeKnown: false,
                externallyAborted: false,
                handoff: 'none',
            };
        },
        endPrompt(options) {
            directory.endPrompt();
            const ended = promptExecution;
            if (ended !== undefined) {
                ended.accepting = false;
                ended.externallyAborted = options?.externallyAborted === true;
                ended.remoteOutcomeKnown = options?.remoteOutcomeKnown === true || options?.stopReason !== undefined;
                if (ended.remoteOutcomeKnown)
                    for (const call of ended.calls)
                        ended.terminalCalls.add(call);
                ended.queueAbort.abort(new Error('ACP prompt ended'));
                drainingPrompts.add(ended);
            }
            promptExecution = undefined;
            onTeamReport = undefined;
            onTurnConcluded = undefined;
            onSuccessfulToolResult = undefined;
            adapterPromptOrdinal = undefined;
            presented.clear();
        },
        async drainPrompt() {
            const pending = [...drainingPrompts];
            await Promise.all(pending.map(async (scope) => {
                while (scope.calls.size > 0)
                    await Promise.allSettled([...scope.calls].flatMap((call) => (call.promise === undefined ? [] : [call.promise])));
                if (scope.batchFailed)
                    throw new AcpHostSettlementError('ACP_HOST_TOOL_RECONCILIATION_REQUIRED', {
                        remoteOutcomeKnown: scope.remoteOutcomeKnown,
                    });
                if ([...pendingFeedback.values()].some((entry) => entry.scope === scope))
                    throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                        remoteOutcomeKnown: scope.remoteOutcomeKnown,
                    });
                if (scope.remoteOutcomeKnown &&
                    !scope.externallyAborted &&
                    scope.bodySignal?.aborted !== true &&
                    [...scope.terminalCalls].some((call) => call.abortedBeforeDispatch === true)) {
                    drainingPrompts.delete(scope);
                    throw new AcpHostSettlementError('ACP_HOST_TOOL_NOT_DISPATCHED');
                }
                drainingPrompts.delete(scope);
            }));
        },
        async flushHostFeedback() {
            for (const [key, pending] of [...pendingFeedback]) {
                // Adapter replacement can replace both Agent and Session objects. A
                // replacement Session is eligible only when its immutable header and
                // complete original event prefix match the retained baseline.
                const serviceContext = ctx[Context.root] ?? ctx;
                const currentAgents = serviceContext.get('agents', false) ?? (ctx[Context.root] === undefined ? agents : undefined);
                const currentAgent = currentAgents?.get(sessionId);
                const sessions = serviceContext.get('sessions', false);
                const currentSession = sessions?.get(sessionId);
                if (currentAgent === undefined ||
                    currentAgent.id !== sessionId ||
                    (sessions !== undefined && currentSession !== currentAgent.session))
                    throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                        remoteOutcomeKnown: pending.scope.remoteOutcomeKnown,
                    });
                if (currentAgent.session !== pending.baselineSession) {
                    pending.continuity ??= feedbackContinuityOf(pending.baselineSession, pending.boundary.eventCount);
                    if (!matchesFeedbackContinuity(currentAgent.session, pending.continuity))
                        throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                            remoteOutcomeKnown: pending.scope.remoteOutcomeKnown,
                        });
                }
                const acceptance = observeFeedbackAcceptance(currentAgent, pending.context, pending.boundary);
                if (acceptance === 'accepted') {
                    pendingFeedback.delete(key);
                    continue;
                }
                if (acceptance !== 'missing')
                    throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                        remoteOutcomeKnown: pending.scope.remoteOutcomeKnown,
                    });
                try {
                    currentAgent.inject(pending.context);
                    pendingFeedback.delete(key);
                }
                catch {
                    if (observeFeedbackAcceptance(currentAgent, pending.context, pending.boundary) === 'accepted')
                        pendingFeedback.delete(key);
                    else
                        throw new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                            remoteOutcomeKnown: pending.scope.remoteOutcomeKnown,
                        });
                }
            }
            const scopes = new Set(drainingPrompts);
            if (promptExecution !== undefined)
                scopes.add(promptExecution);
            for (const scope of scopes) {
                scope.feedbackCommitFailed = [...pendingFeedback.values()].some((entry) => entry.scope === scope);
                if (!scope.feedbackCommitFailed &&
                    !scope.batchFailed &&
                    promptExecution === scope &&
                    !scope.remoteOutcomeKnown &&
                    !scope.externallyAborted)
                    scope.accepting = true;
                if (scope.calls.size === 0 && !scope.feedbackCommitFailed && !scope.batchFailed)
                    drainingPrompts.delete(scope);
            }
        },
        hasPendingCalls() {
            return calls.size > 0;
        },
        hasUncommittedFeedback() {
            return pendingFeedback.size > 0;
        },
        hasRetainedFeedback() {
            return pendingFeedback.size > 0;
        },
        waitForCallsSettled: waitForAcceptedCalls,
        presentTool(call) {
            if (wireProfile === 'antigravity' && isAntigravityInteractionCall(call))
                return call;
            const identity = identityOf(call);
            const previousName = presented.get(call.toolCallId);
            const reportedTool = identity.tool ?? previousName;
            const program = (identity.source !== undefined &&
                identity.tool === undefined &&
                !(identity.source === 'name' && call.name === RUN_CODE_NAME)) ||
                (reportedTool !== undefined && reportedTool !== RUN_CODE_NAME)
                ? undefined
                : programCallReceipts.claim(call.toolCallId, call.rawOutput);
            if (program !== undefined) {
                presented.set(call.toolCallId, RUN_CODE_NAME);
                // The Host consumer reads this symbol after the presentation callback.
                return Object.assign({ ...call, name: RUN_CODE_NAME, title: RUN_CODE_NAME }, { [hostProgramCalls]: program });
            }
            const deferred = wireProfile === 'codebuddy' ? codeBuddyDeferredInput(call, serverName) : undefined;
            const acceptedDeferred = deferred?.tool !== undefined &&
                identity.source === 'codebuddy-deferred-input' &&
                identity.tool === deferred.tool;
            const wrapperCall = deferred !== undefined;
            const definition = identity.tool === undefined ? undefined : wire.byName.get(identity.tool);
            if (wireProfile === 'codex') {
                // Nonempty ACP content may contain new diagnostics independent of the
                // prior rawOutput. Never hide it behind a remembered control receipt.
                if (call.content != null) {
                    if (call.content.length > 0)
                        waitCallsWithOtherContent.add(call.toolCallId);
                    else
                        waitCallsWithOtherContent.delete(call.toolCallId);
                }
                if (codexConflictsWithTool(call, serverName, 'wait_agent')) {
                    identifiedWaitCalls.delete(call.toolCallId);
                    deferredWaitReceipts.revoke(call.toolCallId);
                }
                else if (definition?.name === 'wait_agent' &&
                    directory.isLive() &&
                    directory.isDefinitionLive(definition) &&
                    directory.prompt !== undefined &&
                    !directory.prompt.aborted) {
                    identifiedWaitCalls.add(call.toolCallId);
                }
                else if (identity.source !== undefined && !(identity.source === 'name' && call.name === 'wait_agent')) {
                    identifiedWaitCalls.delete(call.toolCallId);
                    deferredWaitReceipts.revoke(call.toolCallId);
                }
                if (call.rawOutput !== undefined &&
                    directory.isLive() &&
                    directory.prompt !== undefined &&
                    !directory.prompt.aborted &&
                    identifiedWaitCalls.has(call.toolCallId)) {
                    deferredWaitReceipts.observe(call.toolCallId, call.rawOutput);
                }
                if (waitCallsWithOtherContent.has(call.toolCallId))
                    deferredWaitReceipts.revoke(call.toolCallId);
            }
            let name = definition?.name ?? (wrapperCall ? undefined : presented.get(call.toolCallId));
            if (name === undefined && wireProfile === 'antigravity') {
                const tool = antigravityPresentationTool(call, serverName);
                name = (wire.byName.get(tool)?.name) ?? resolveAntigravityNativeTool(call);
            }
            if (name === undefined)
                return call;
            presented.set(call.toolCallId, name);
            const presentTeam = (result) => {
                if (!teamContext ||
                    !definition ||
                    (definition.name !== 'subagent' &&
                        definition.name !== 'subagent_fork' &&
                        definition.name !== 'subagent_oar' &&
                        definition.name !== 'send_message') ||
                    !directory.isLive() ||
                    !directory.isDefinitionLive(definition) ||
                    !directory.prompt ||
                    directory.prompt.aborted)
                    return result;
                // The native delegation tools inherit the parent's directory; none accepts a cwd argument.
                const workspace = definition.name === 'send_message' ? undefined : ctx.get('workingDirectory', false)?.get(agent.session);
                return withDshTeamPermissionPresentation(result, { tool: definition.name, ...(workspace && { workspace }) });
            };
            if (wireProfile !== 'antigravity') {
                return presentTeam({
                    ...call,
                    ...(acceptedDeferred && deferred.params !== undefined ? { rawInput: deferred.params } : {}),
                    title: name,
                    name,
                    ...(name === 'bash' ? { kind: 'execute' } : {}),
                });
            }
            const { rawInput, rawOutput, content, title } = normalizeAntigravityPresentation(call.rawInput, call.rawOutput, call.content, name);
            // Same tool title as the native host. Transport capability names stay out of the conversation row.
            return presentTeam({
                ...call,
                rawInput,
                rawOutput,
                ...(content !== undefined ? { content } : {}),
                title: typeof title === 'string' && title.trim() ? title : name,
                name,
                ...(name === 'bash' || name === 'pwsh' || name.startsWith('terminal_') ? { kind: 'execute' } : {}),
                ...(name === 'read' || name === 'read_image' ? { kind: 'read' } : {}),
                ...(name === 'edit' || name === 'write' || name === 'str_replace_editor' ? { kind: 'edit' } : {}),
                ...(name === 'glob' || name === 'grep' ? { kind: 'search' } : {}),
                ...(name === 'web_fetch' || name === 'web_search' ? { kind: 'fetch' } : {}),
            });
        },
        toolControlOutcome(toolCallId) {
            return directory.isLive() && directory.prompt !== undefined && !directory.prompt.aborted
                ? deferredWaitReceipts.outcome(toolCallId)
                : undefined;
        },
        inspectPermission,
        invalidPatchFeedback(call) {
            // A matching qualified name must not override contradictory MCP metadata.
            if (codeBuddyConflictsWithTool(call, serverName, 'apply_patch'))
                return;
            if (call._meta &&
                Object.hasOwn(call._meta, 'mcp') &&
                antigravityToolIdentity(call, serverName).tool !== 'apply_patch')
                return;
            // A permission envelope may carry additional approval context. Only unwrap
            // the exact wire shape that established this tool's identity, never a
            // presentation reconstructed from earlier streaming updates.
            const wrapped = wireProfile === 'codebuddy'
                ? exactCodeBuddyDeferredArguments(call, serverName, 'apply_patch')
                : wireProfile === 'codex'
                    ? exactCodexMcpArguments(call, serverName, 'apply_patch')
                    : undefined;
            const error = dshPatchSyntaxError(ctx, agent, definitions.get('apply_patch'), wrapped ?? call.rawInput);
            if (!error)
                return;
            return {
                text: 'DSH rejected the previous apply_patch request. ' + error,
                isCurrentOwner: () => ctx.get('agents', false)?.get(agent.id) === agent,
            };
        },
        permissionSignal(request) {
            return directory.permissionSignal(request);
        },
        validatePermissionDecision(request, peerIdentity) {
            return directory.validatePermission(request, () => definitionOf(request.toolCall, peerIdentity));
        },
        elicitationSignal(request, toolCall) {
            const existing = directory.permissionSignal(request);
            if (existing !== undefined)
                return existing;
            const target = elicitationTarget(request, toolCall);
            const captured = directory.capturePrompt();
            return target === undefined || captured.signal === undefined
                ? undefined
                : directory.capturePermission(request, captured, target);
        },
        validateElicitationDecision(request, toolCall) {
            if (directory.permissionSignal(request) === undefined)
                return undefined;
            return directory.validatePermission(request, () => elicitationTarget(request, toolCall));
        },
        elicitationToolName(request, toolCall) {
            if (!directory.isLive() || directory.prompt === undefined || directory.prompt.aborted)
                return undefined;
            const definition = elicitationTarget(request, toolCall);
            if (definition === undefined || !directory.isDefinitionLive(definition))
                return undefined;
            // Only the plain, exact Agent question can be relabelled without losing extra context.
            return request.message === `Allow the ${serverName} MCP server to run tool "${toolCall.rawInput.tool}"?`
                ? definition.name
                : undefined;
        },
        close(graceMs = 5_000) {
            closing ??= (async () => {
                lifetime.abort(new Error('ACP DSH tools connection closed'));
                deferredWaitReceipts.clear();
                identifiedWaitCalls.clear();
                waitCallsWithOtherContent.clear();
                for (const dispose of listeners.splice(0))
                    dispose();
                if (promptExecution !== undefined) {
                    promptExecution.accepting = false;
                    drainingPrompts.add(promptExecution);
                    promptExecution = undefined;
                }
                directory.endPrompt();
                presented.clear();
                // Revoke execution and stop admission immediately, but keep admitted
                // HTTP responses alive until their handlers have delivered settlement.
                // Destroying sockets first loses the cancellation/result tail even
                // when the native tool has already observed the revoked lifetime.
                const closed = new Promise((resolve) => {
                    http.close(() => resolve());
                });
                await waitWithin(Promise.allSettled([...responseTails]), graceMs);
                http.closeAllConnections();
                await waitWithin(closed, graceMs);
                await waitWithin(Promise.allSettled([...sessions].map((server) => server.close())), graceMs);
                await waitWithin(waitForAcceptedCalls(), graceMs);
            })();
            return closing.then(async () => {
                // Owner-triggered close must not await its own disposer. Ordinary
                // transport close stays bounded. Cordis retains this consumer's
                // committed tools dependency until its accepted-call drain completes,
                // even when provider withdrawal starts after consumer disposal.
                if (pipelineOwnerClosing)
                    return;
                const retirement = pipelineOwner.dispose();
                if (calls.size === 0)
                    return await retirement;
                void retirement.catch((error) => ctx.logger.error(error));
            });
        },
    };
    retirePipelineConsumer = () => lease.close();
    if (pipelineOwnerClosing) {
        await lease.close();
        return undefined;
    }
    const refreshDirectory = () => {
        if (!directory.isLive(false)) {
            void lease.close();
            return;
        }
        // Revocation is sticky for this advertised owner. Even an empty directory
        // keeps the transport alive for accepted responses and native Agent work.
        // A later prompt must resolve a fresh directory; never bind names in place.
        directory.revokeStaleTools();
        cancelWithdrawnToolCalls();
    };
    listeners.push(ctx.on('tools/change', refreshDirectory));
    if (projectGrants.size > 0)
        listeners.push(ctx.on('session/event', (session, event) => {
            if (session === agent.session && event.type === 'workspace-root/change')
                refreshDirectory();
        }));
    if (readNativeFileTools !== undefined || projectGrants.size > 0)
        listeners.push(ctx.on('loader/volatile-update', refreshDirectory));
    listeners.push(ctx.on('agent/disposed', ({ agent: disposed }) => {
        if (disposed === agent)
            void lease.close();
    }));
    listeners.push(ctx.on('internal/service', (name) => {
        if (!['subagents', 'agents', 'tools'].includes(name))
            return;
        refreshDirectory();
    }));
    return lease;
}
//# sourceMappingURL=bridge.js.map