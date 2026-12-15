export function isAgyHookInput(value) {
    if (typeof value !== 'object' || value === null)
        return false;
    const input = value;
    return (typeof input.sessionId === 'string' &&
        input.sessionId.length > 0 &&
        typeof input.cwd === 'string' &&
        input.cwd.length > 0 &&
        input.toolName === 'run_command' &&
        typeof input.args === 'object' &&
        input.args !== null &&
        !Array.isArray(input.args));
}
// A lost response might already be a denial. An approval prompt could honor an earlier grant.
export const HOOK_UNAVAILABLE = { decision: 'deny', reason: 'The tool policy could not be verified.' };
export const HOOK_DEADLINE_MS = 8_000;
export const HOOK_SOCKET_ENV = 'DSH_ACP_AGY_HOOK_SOCKET';
export const HOOK_KEY_ENV = 'DSH_ACP_AGY_HOOK_KEY';
export async function readHookJson(stream) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > 256 * 1024)
            throw new Error('ACP_AGY_HOOK_INPUT_TOO_LARGE');
        chunks.push(buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
//# sourceMappingURL=agy-hook-wire.js.map