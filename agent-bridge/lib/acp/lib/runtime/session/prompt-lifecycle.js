import { performance } from 'node:perf_hooks';
import { AcpClientError } from "../../protocol/v1/errors.js";
import { isDevinResourceError, providerErrorCodes } from "../../protocol/v1/request-error.js";
import { waitWithin } from "../process/timeout.js";
const safeAcpErrorCodes = new Set([
    ...providerErrorCodes,
    'ACP_ABORTED',
    'ACP_AUTH_REQUIRED',
    'ACP_BINDING_PERSIST_FAILED',
    'ACP_CRASH',
    'ACP_CONFIG_CHANGE_DURING_PROMPT',
    'ACP_PROTOCOL_ERROR',
    'ACP_RESOURCE_EXHAUSTED',
    'ACP_SPAWN_FAILURE',
    'ACP_TIMEOUT',
    'ACP_STEERING_OUTCOME_UNKNOWN',
    'ACP_STEERING_FAILED',
    'ACP_TEAM_TOOL_FAILED',
    'ACP_HOST_GENERATION_STILL_ACTIVE',
    'ACP_HOST_TOOL_NOT_DISPATCHED',
    'ACP_HOST_FEEDBACK_COMMIT_FAILED',
    'ACP_HOST_TOOL_RECONCILIATION_REQUIRED',
]);
function structuredAcpErrorCode(error) {
    try {
        if (typeof error !== 'object' || error === null || !('code' in error))
            return 'unavailable';
        const code = error.code;
        return typeof code === 'string' && safeAcpErrorCodes.has(code) ? code : 'unavailable';
    }
    catch {
        return 'unavailable';
    }
}
function structuredJsonRpcCode(error) {
    try {
        if (typeof error !== 'object' || error === null)
            return null;
        const cause = error.cause;
        if (typeof cause !== 'object' || cause === null || !('code' in cause))
            return null;
        const code = cause.code;
        return typeof code === 'number' && Number.isSafeInteger(code) ? code : null;
    }
    catch {
        return null;
    }
}
function structuredProviderErrorKind(error) {
    try {
        if (error instanceof AcpClientError && error.kind === 'resource-exhausted')
            return 'resource_exhausted';
        if (typeof error !== 'object' || error === null || !('cause' in error))
            return 'unavailable';
        const cause = error.cause;
        if (typeof cause !== 'object' || cause === null || !('data' in cause))
            return 'unavailable';
        const data = cause.data;
        return isDevinResourceError(data) ? 'resource_exhausted' : 'unavailable';
    }
    catch {
        return 'unavailable';
    }
}
export function startPromptTrace(trace, dshSessionId, sessionId, leaseId, promptOrdinal) {
    const start = performance.now();
    const acpSessionId = trace.id('acp-session', sessionId);
    const fields = {
        sessionId: trace.id('dsh-session', dshSessionId) ?? 'unavailable',
        ...(acpSessionId === undefined ? {} : { acpSessionId }),
        ...(leaseId === undefined ? {} : { leaseId }),
        promptOrdinal,
    };
    trace.emit({ type: 'adapter-prompt/start', ...fields });
    return (response, error) => {
        const failure = error === undefined
            ? undefined
            : trace.collect(() => ({
                operation: 'session/prompt',
                errorCode: structuredAcpErrorCode(error),
                providerErrorKind: structuredProviderErrorKind(error),
                jsonRpcCode: structuredJsonRpcCode(error),
            }));
        trace.emit({
            type: 'adapter-prompt/end',
            ...fields,
            durationMs: Math.max(0, Math.round(performance.now() - start)),
            stopReason: response?.stopReason === 'end_turn' ||
                response?.stopReason === 'max_tokens' ||
                response?.stopReason === 'cancelled' ||
                response?.stopReason === 'refusal' ||
                response?.stopReason === 'max_turn_requests'
                ? response.stopReason
                : 'unknown',
            ...failure,
        });
    };
}
/** Cancel the remote turn, then retire only its original transport if the Agent ignores cancellation. */
export function watchPromptCancellation(prompting, signal, connection, sessionId, graceMs, mayHaveStarted, isCurrent) {
    let settled = false;
    void prompting.then(() => {
        settled = true;
    }, () => {
        settled = true;
    });
    const onAbort = () => {
        if (settled || !mayHaveStarted())
            return;
        void connection.cancel(sessionId).catch(() => undefined);
        void waitWithin(prompting, graceMs).then((response) => {
            if (response !== undefined || settled || !isCurrent() || connection.isClosed)
                return;
            // The remote outcome is now unknown. Closing the connection rejects
            // the still-pending prompt, allowing the adapter's existing recovery
            // guard to take over instead of hanging the DSH turn indefinitely.
            void connection.close().catch(() => undefined);
        }, () => {
            /* prompt failed inside the grace period; no escalation needed */
        });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted)
        onAbort();
    return () => signal?.removeEventListener('abort', onAbort);
}
//# sourceMappingURL=prompt-lifecycle.js.map