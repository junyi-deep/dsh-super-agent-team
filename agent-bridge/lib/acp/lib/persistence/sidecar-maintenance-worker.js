import { parentPort, workerData } from 'node:worker_threads';
import { maintainSidecar } from "./sidecar-maintenance-operation.js";
function failureCode(error) {
    if (typeof error !== 'object' || error === null)
        return 'SIDECAR_MAINTENANCE_FAILED';
    if ('code' in error && error.code === 'SIDECAR_RECLAIM_PENDING')
        return error.code;
    const sqlite = 'errcode' in error && typeof error.errcode === 'number' ? error.errcode & 255 : 0;
    if (sqlite === 5 || sqlite === 6)
        return 'SQLITE_BUSY';
    if (sqlite === 13 || ('code' in error && error.code === 'ENOSPC'))
        return 'SQLITE_FULL';
    if (sqlite === 11 || sqlite === 26 || (error instanceof Error && error.message.startsWith('ACP_ACTIVITY_CORRUPT:')))
        return 'SIDECAR_INTEGRITY';
    return 'SIDECAR_MAINTENANCE_FAILED';
}
const { dbPath, mode } = workerData;
let response;
try {
    response = { ok: true, value: maintainSidecar(dbPath, mode) };
}
catch (error) {
    response = {
        ok: false,
        code: failureCode(error),
        message: error instanceof Error ? error.message : 'Sidecar maintenance failed',
    };
}
parentPort.postMessage(response);
//# sourceMappingURL=sidecar-maintenance-worker.js.map