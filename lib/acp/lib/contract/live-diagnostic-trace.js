/** Create a disabled observer with no process-wide state; the caller owns its disposal. */
export function createLiveDiagnosticTrace() {
    const states = new Set();
    let current;
    let failures = 0;
    let disposed = false;
    let disposing;
    const closeState = (state) => {
        state.closed = true;
        if (current === state)
            current = undefined;
        if (state.pending.size === 0)
            states.delete(state);
        return Promise.all(state.pending).then(() => {
            states.delete(state);
        });
    };
    return {
        install(sink) {
            if (disposed)
                throw new Error('Live diagnostic owner has been disposed');
            if (current !== undefined)
                void closeState(current);
            const state = { sink, pending: new Set(), closed: false };
            states.add(state);
            current = state;
            return () => closeState(state);
        },
        enabled() {
            return current !== undefined;
        },
        id(kind, value) {
            const state = current;
            if (state === undefined)
                return undefined;
            if (value === undefined || value === null)
                return 'unavailable';
            try {
                const id = state.sink.id(kind, value);
                return typeof id === 'string' && (/^h:[a-f0-9]{24}$/.test(id) || id === 'unavailable') ? id : 'unavailable';
            }
            catch {
                failures += 1;
                return undefined;
            }
        },
        fingerprint(kind, value) {
            const state = current;
            if (state === undefined)
                return undefined;
            try {
                const fingerprint = state.sink.fingerprint(kind, value);
                const { hmac, bytes, complete } = fingerprint;
                const validHmac = typeof hmac === 'string' && /^h:[a-f0-9]{24}$/.test(hmac);
                return {
                    hmac: validHmac ? hmac : 'unavailable',
                    bytes: typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null,
                    complete: complete === true && validHmac,
                };
            }
            catch {
                failures += 1;
                return undefined;
            }
        },
        collect(factory) {
            if (current === undefined)
                return undefined;
            try {
                return factory();
            }
            catch {
                failures += 1;
                return undefined;
            }
        },
        emit(event) {
            const state = current;
            if (state === undefined)
                return;
            // Reserve before calling user code so reentrant disposal also awaits this write.
            const completion = Promise.withResolvers();
            state.pending.add(completion.promise);
            const settle = () => {
                state.pending.delete(completion.promise);
                if (state.closed && state.pending.size === 0)
                    states.delete(state);
                completion.resolve();
            };
            try {
                void Promise.resolve(state.sink(event)).then(settle, () => {
                    failures += 1;
                    settle();
                });
            }
            catch {
                failures += 1;
                settle();
            }
        },
        noteFailure() {
            if (current !== undefined)
                failures += 1;
        },
        failureCount() {
            return failures;
        },
        dispose() {
            if (disposing !== undefined)
                return disposing;
            disposed = true;
            current = undefined;
            disposing = Promise.all([...states].map(closeState)).then(() => undefined);
            return disposing;
        },
    };
}
//# sourceMappingURL=live-diagnostic-trace.js.map