/** Preserve public Remote error codes and redact private subprocess diagnostics. */
import { LlmError } from '@deepseek-ai/dsh-llm';
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol';
import { AcpClientError, publicAcpErrorMessage } from "../protocol/v1/errors.js";
export function acpRemoteError(error) {
    return new RemoteError(`dsh-acp/${error.category}`, error.message, {
        kind: error.kind,
        correlationId: error.correlationId,
    }, { cause: error });
}
export function acpRemoteFailure(category, message, cause) {
    return new RemoteError(`dsh-acp/${category}`, publicAcpErrorMessage(message), {
        kind: null,
        correlationId: null,
    }, cause === undefined ? undefined : { cause });
}
export function badRequest(message) {
    return new RemoteError('gateway/bad-request', publicAcpErrorMessage(message), {});
}
export async function preserveAcpFailure(operation) {
    try {
        return await operation();
    }
    catch (error) {
        if (error instanceof AcpClientError)
            throw acpRemoteError(error);
        if (error instanceof LlmError && (error.code === 'ACP_CODEX_SESSION_IN_USE' || error.code === 'ACP_CODEX_PROVIDER_CHANGED'))
            throw acpRemoteFailure('resume-conflict', error.message, error);
        if (error instanceof LlmError && error.code === 'ACP_SESSION_CWD_UNAVAILABLE')
            throw acpRemoteFailure('resume-conflict', error.message, error);
        if (error instanceof LlmError && error.code === 'ACP_MODEL_SWITCH_UNAVAILABLE')
            throw new RemoteError('dsh-acp/model-switch-unavailable', publicAcpErrorMessage(error.message), { reason: 'existing-session' }, { cause: error });
        if (remoteErrorOf(error))
            throw error;
        throw new RemoteError('gateway/internal', 'The ACP operation failed.', {}, { cause: error });
    }
}
//# sourceMappingURL=errors.js.map