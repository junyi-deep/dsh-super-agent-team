import { LlmError } from '@deepseek-ai/dsh-llm';
export function launchRestoreUnavailable(message) {
    return LlmError.fromFailure({ code: 'ACP_RECONCILIATION_REQUIRED', message });
}
export function assertIdleForLaunchReplacement(runtime) {
    if (runtime.isBusy ||
        runtime.hostSettlementPending ||
        runtime.hasPendingHostCalls?.() ||
        runtime.hasRetainedHostFeedback?.() ||
        runtime.hasUncommittedHostFeedback?.())
        throw LlmError.fromFailure({
            code: 'ACP_RECOVERY_REQUIRED',
            message: 'The previous ACP process is still working or has undelivered results.',
        });
}
//# sourceMappingURL=edited-launch.js.map