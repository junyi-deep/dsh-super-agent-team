import { Worker } from 'node:worker_threads';
export function compactSidecar(dbPath, mode = 'compact') {
    // tsc emits a standalone worker beside this module. Source execution is used by the repository tests.
    const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
    const worker = new Worker(new URL(`./sidecar-maintenance-worker.${extension}`, import.meta.url), {
        workerData: { dbPath, mode },
        execArgv: [],
    });
    return new Promise((resolve, reject) => {
        worker.once('error', reject);
        worker.once('message', (message) => {
            if (message.ok)
                resolve(message.value);
            else
                reject(Object.assign(new Error(message.message), { code: message.code }));
        });
        worker.once('exit', (code) => reject(new Error(`Sidecar maintenance worker exited before reporting a result (${code})`)));
    });
}
//# sourceMappingURL=sidecar-maintenance.js.map