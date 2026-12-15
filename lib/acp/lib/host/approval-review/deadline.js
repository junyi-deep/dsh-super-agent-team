/** Give verification and inference separate budgets while preserving a single cancellation signal for the worker. */
export function reviewDeadline(caller, lifetime, phaseMs) {
    const timeout = new AbortController();
    const signal = AbortSignal.any([caller, lifetime, timeout.signal]);
    const timer = setTimeout(() => timeout.abort(new DOMException('Approval review timed out', 'TimeoutError')), phaseMs);
    timer.unref();
    return {
        signal,
        async beforeInference(check) {
            signal.throwIfAborted();
            await check?.();
            signal.throwIfAborted();
            timer.refresh();
        },
        close: () => clearTimeout(timer),
    };
}
//# sourceMappingURL=deadline.js.map