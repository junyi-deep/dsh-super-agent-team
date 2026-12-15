/** A diagnostic sink must never interrupt the managed-process teardown ladder. */
export function processWarningReporter(report) {
    return (message) => {
        try {
            if (report !== undefined) {
                report(message);
                return;
            }
        }
        catch {
            // A withdrawn or broken Host logger needs an independent fallback.
        }
        console.error(message);
    };
}
//# sourceMappingURL=warnings.js.map