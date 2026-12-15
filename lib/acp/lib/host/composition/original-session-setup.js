import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm';
import { AcpClientError, AcpDisconnectedError } from "../../protocol/v1/errors.js";
import { waitForReconnect } from "../../runtime/session/session-runtime.js";
// The native failed-step hook retries a model request, which could duplicate
// an ACP tool call. Use its normal backoff defaults only for pre-prompt setup.
const policy = resolveRetryPolicy({ mode: 'normal' }, 'ACP original session');
export function isTemporaryDisconnect(error) {
    return error instanceof AcpDisconnectedError || (error instanceof AcpClientError && error.kind === 'timeout');
}
/** Share one budget across initialize and restore for a single admitted user input. */
export function originalSessionSetup(requestSignal, retrySignal, closeTransport) {
    let retries = 0;
    return async (operation, canReconnect) => {
        for (;;) {
            const signal = retries ? retrySignal() : requestSignal;
            signal?.throwIfAborted();
            try {
                await operation(signal);
                return;
            }
            catch (error) {
                signal?.throwIfAborted();
                if (!isTemporaryDisconnect(error) ||
                    policy.mode !== 'normal' ||
                    retries >= policy.maxRetries ||
                    !(await canReconnect()))
                    throw error;
                const life = retrySignal();
                life.throwIfAborted();
                const delay = Math.min(policy.initialDelayMs * 2 ** retries, policy.maxDelayMs);
                retries++;
                await closeTransport();
                await waitForReconnect(life, delay);
            }
        }
    };
}
//# sourceMappingURL=original-session-setup.js.map