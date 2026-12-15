/// <reference types="node" />
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
const ACP_FS_MAX_BYTES = 8 * 1024 * 1024;
export const ACP_FS_MAX_LINES = 20_000;
const ACP_FS_MAX_LINE = 1_000_000;
const ACP_FS_DEFAULT_TIMEOUT_MS = 30_000;
/** An adapter refusal whose audit identity is independent of its display text. */
class AcpFileFailure extends Error {
    reason;
    constructor(reason, message) {
        super(message);
        this.reason = reason;
        this.name = 'AcpFileFailure';
    }
}
function assertPath(value) {
    if (typeof value !== 'string' || value.length === 0 || value.includes('\0'))
        throw new AcpFileFailure('invalid-path', 'ACP fs: path must be a non-empty absolute path without NUL');
    if (!path.isAbsolute(value))
        throw new AcpFileFailure('invalid-path', 'ACP fs: path must be absolute');
    return path.normalize(value);
}
function assertNotAborted(signal) {
    if (signal?.aborted === true)
        throw new Error('ACP fs operation aborted');
}
/**
 * Bounds the host wait even when a Node filesystem promise itself has no
 * cancellation primitive. The underlying syscall may finish later; callers
 * discard its late response. A rename that already committed in the OS cannot
 * be rolled back by this race, so the next operation re-reads disk truth.
 */
async function abortable(operation, signal) {
    if (signal === undefined)
        return await operation;
    if (signal.aborted) {
        void operation.catch(() => undefined);
        assertNotAborted(signal);
    }
    let onAbort;
    const aborted = new Promise((_, reject) => {
        onAbort = () => reject(new Error('ACP fs operation aborted'));
        signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
        return await Promise.race([operation, aborted]);
    }
    finally {
        if (onAbort !== undefined)
            signal.removeEventListener('abort', onAbort);
    }
}
function hash(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
function decode(bytes) {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
function abortOutcome(signal, timeoutSignal) {
    return timeoutSignal.aborted ? 'timeout' : signal.aborted ? 'aborted' : 'aborted';
}
function safeWindowNumber(value) {
    return value !== null && value !== undefined && Number.isSafeInteger(value) ? value : undefined;
}
/** Hash old content without retaining file-sized buffers; cancellation closes the stream. */
async function hashFile(target, signal) {
    signal.throwIfAborted();
    const stream = fs.createReadStream(target, { highWaterMark: 64 * 1024, signal });
    try {
        const digest = createHash('sha256');
        for await (const chunk of stream)
            digest.update(chunk);
        signal.throwIfAborted();
        return digest.digest('hex');
    }
    finally {
        stream.destroy();
    }
}
function readWindowFields(params) {
    const line = safeWindowNumber(params.line);
    const limit = safeWindowNumber(params.limit);
    return { ...(line === undefined ? {} : { line }), ...(limit === undefined ? {} : { limit }) };
}
function readFailureReason(error, signal, timeoutSignal) {
    if (timeoutSignal.aborted)
        return 'timeout';
    if (signal.aborted)
        return 'aborted';
    return error instanceof AcpFileFailure ? error.reason : 'io-error';
}
async function emitRead(options, params, event, completed = false) {
    const enriched = { ...event, ...readWindowFields(params) };
    if (completed)
        await emitCompleted(options, enriched);
    else
        await emit(options.audit, enriched);
}
function checkReadWindow(text, line, limit) {
    // ACP v1 permits zero for both fields. A zero line is treated as the first
    // line (the same compatibility behavior used by the reference clients),
    // while a zero limit intentionally returns an empty window.
    if (line !== undefined && line !== null && (!Number.isSafeInteger(line) || line < 0))
        throw new AcpFileFailure('invalid-line', 'ACP fs: line must be a safe non-negative integer');
    // Some ACP agents send a very large sentinel limit. It is accepted while
    // the requested window fits the host's maximum; a window that would have to
    // be cut is refused below, never returned as a silently shortened file.
    if (limit !== undefined && limit !== null && (!Number.isSafeInteger(limit) || limit < 0))
        throw new AcpFileFailure('invalid-limit', 'ACP fs: limit must be a safe non-negative integer');
    if ((line === undefined || line === null) && (limit === undefined || limit === null))
        return text;
    const rows = text.split('\n');
    const start = line === undefined || line === null ? 0 : Math.max(0, line - 1);
    if (limit === 0)
        return '';
    if (limit !== undefined && limit !== null && limit > ACP_FS_MAX_LINES && rows.length - start > ACP_FS_MAX_LINES)
        throw new AcpFileFailure('line-limit-exceeded', 'line limits exceeded');
    return rows.slice(start, limit === undefined || limit === null ? undefined : start + limit).join('\n');
}
async function emit(audit, event) {
    if (audit !== undefined)
        await audit(event);
}
async function emitCompleted(options, event) {
    try {
        await emit(options.audit, event);
    }
    catch (error) {
        // A successful read/rename is a fact about the filesystem. Do not turn an
        // audit sink outage into a retriable ACP operation with the opposite meaning.
        try {
            await options.onAuditError?.(error, event);
        }
        catch {
            /* warning sinks are best effort */
        }
    }
}
/** Native Agent Access file handlers. There is no workspace allow-list here by design. */
export function createAcpFileSystemHandlers(options) {
    const maxBytes = options.maxBytes ?? ACP_FS_MAX_BYTES;
    const lifecycle = new AbortController();
    const signal = options.signal === undefined ? lifecycle.signal : AbortSignal.any([options.signal, lifecycle.signal]);
    const timeoutMs = options.timeoutMs ?? ACP_FS_DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1)
        throw new TypeError('ACP fs: timeoutMs must be positive');
    if (!Number.isInteger(maxBytes) || maxBytes < 1)
        throw new TypeError('ACP fs: maxBytes must be positive');
    const writeFile = options.io?.writeFile ?? fs.promises.writeFile;
    const openFile = options.io?.open ?? fs.promises.open;
    const rename = options.io?.rename ?? fs.promises.rename;
    const readTextFile = async (params) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const requestSignal = AbortSignal.any([signal, timeoutSignal]);
        const auditPath = typeof params.path === 'string' ? params.path : String(params.path);
        let target = auditPath;
        let handle;
        let bytes = Buffer.alloc(0);
        try {
            target = assertPath(params.path);
            assertNotAborted(requestSignal);
            if (options.io?.beforeRead !== undefined)
                await abortable(options.io.beforeRead(), requestSignal);
            // Prefer stat before open to avoid blocking libuv worker threads on FIFOs and
            // other non-regular files. Keep the post-open stat as a TOCTOU defense.
            const pre = await abortable(fs.promises.stat(target), requestSignal);
            if (!pre.isFile())
                throw new AcpFileFailure('not-regular-file', 'target is not a regular file');
            const opening = openFile(target, 'r');
            try {
                handle = await abortable(opening, requestSignal);
            }
            catch (error) {
                if (requestSignal.aborted) {
                    void opening.then((lateHandle) => lateHandle.close()).catch(() => undefined);
                }
                throw error;
            }
            const stat = await abortable(handle.stat(), requestSignal);
            if (!stat.isFile())
                throw new AcpFileFailure('not-regular-file', 'target is not a regular file');
            if (stat.size > maxBytes)
                throw new AcpFileFailure('file-too-large', `file exceeds ${String(maxBytes)} bytes`);
            bytes = Buffer.alloc(stat.size);
            let offset = 0;
            while (offset < bytes.length) {
                const read = await abortable(handle.read(bytes, offset, bytes.length - offset, offset), requestSignal);
                if (read.bytesRead === 0)
                    break;
                offset += read.bytesRead;
            }
            if (offset !== bytes.length)
                bytes = bytes.subarray(0, offset);
        }
        catch (error) {
            await emitRead(options, params, {
                operation: 'read',
                path: target,
                bytes: 0,
                beforeHash: null,
                afterHash: null,
                outcome: requestSignal.aborted ? abortOutcome(requestSignal, timeoutSignal) : 'error',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
                reason: readFailureReason(error, requestSignal, timeoutSignal),
            });
            throw new Error(`ACP fs/read_text_file failed for ${target}: ${error instanceof Error ? error.message : String(error)}`);
        }
        finally {
            if (handle !== undefined) {
                if (requestSignal.aborted)
                    void handle.close().catch(() => { });
                else
                    await handle.close().catch(() => { });
            }
        }
        const beforeHash = hash(bytes);
        let content;
        try {
            content = decode(bytes);
        }
        catch {
            await emitRead(options, params, {
                operation: 'read',
                path: target,
                bytes: bytes.byteLength,
                beforeHash,
                afterHash: null,
                outcome: 'error',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
                reason: 'invalid-utf8',
            });
            throw new Error(`ACP fs/read_text_file refused ${target}: content is not valid UTF-8`);
        }
        try {
            const result = checkReadWindow(content, params.line, params.limit);
            const lines = result.split('\n');
            if (lines.length > ACP_FS_MAX_LINES || lines.some((row) => row.length > ACP_FS_MAX_LINE)) {
                throw new AcpFileFailure('line-limit-exceeded', 'line limits exceeded');
            }
            await emitRead(options, params, {
                operation: 'read',
                path: target,
                bytes: Buffer.byteLength(result),
                beforeHash,
                afterHash: beforeHash,
                outcome: 'ok',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
            }, true);
            return { content: result };
        }
        catch (error) {
            await emitRead(options, params, {
                operation: 'read',
                path: target,
                bytes: bytes.byteLength,
                beforeHash,
                afterHash: null,
                outcome: requestSignal.aborted ? abortOutcome(requestSignal, timeoutSignal) : 'error',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
                reason: readFailureReason(error, requestSignal, timeoutSignal),
            });
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`ACP fs/read_text_file refused ${target}: ${message}`);
        }
    };
    const writeTextFile = async (params) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const requestSignal = AbortSignal.any([signal, timeoutSignal]);
        const auditPath = typeof params.path === 'string' ? params.path : String(params.path);
        let target = auditPath;
        let bytes = new Uint8Array(0);
        try {
            target = assertPath(params.path);
            assertNotAborted(requestSignal);
            if (options.io?.beforeWrite !== undefined)
                await abortable(options.io.beforeWrite(), requestSignal);
            if (typeof params.content !== 'string' || params.content.length > maxBytes)
                throw new Error(`content exceeds ${String(maxBytes)} bytes`);
            bytes = new TextEncoder().encode(params.content);
            if (bytes.byteLength > maxBytes)
                throw new Error(`UTF-8 content exceeds ${String(maxBytes)} bytes`);
        }
        catch (error) {
            await emit(options.audit, {
                operation: 'write',
                path: target,
                bytes: bytes.byteLength,
                beforeHash: null,
                afterHash: null,
                outcome: requestSignal.aborted ? abortOutcome(requestSignal, timeoutSignal) : 'error',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
            });
            throw new Error(`ACP fs/write_text_file refused ${target}: ${error instanceof Error ? error.message : String(error)}`);
        }
        const parent = path.dirname(target);
        let mode = 0o600;
        let beforeHash = null;
        try {
            const stat = await fs.promises.lstat(target);
            if (stat.isSymbolicLink())
                throw new Error('symlink targets are not replaceable');
            if (!stat.isFile())
                throw new Error('target is not a regular file');
            mode = stat.mode & 0o7777;
            beforeHash = await hashFile(target, requestSignal);
        }
        catch (error) {
            if (error.code !== 'ENOENT') {
                await emit(options.audit, {
                    operation: 'write',
                    path: target,
                    bytes: bytes.byteLength,
                    beforeHash,
                    afterHash: null,
                    outcome: requestSignal.aborted ? abortOutcome(requestSignal, timeoutSignal) : 'error',
                    acpSessionId: params.sessionId,
                    profileId: options.profileId,
                });
                throw new Error(`ACP fs/write_text_file failed for ${target}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        const temp = path.join(parent, `.dsh-acp-${path.basename(target)}-${randomUUID()}.tmp`);
        try {
            const writing = writeFile(temp, bytes, { flag: 'wx', mode });
            try {
                await abortable(writing, requestSignal);
            }
            catch (error) {
                if (requestSignal.aborted) {
                    void writing
                        .then(() => fs.promises.rm(temp, { force: true }), () => fs.promises.rm(temp, { force: true }))
                        .catch(() => undefined);
                }
                throw error;
            }
            await abortable(fs.promises.chmod(temp, mode), requestSignal);
            if (beforeHash !== null) {
                const currentHash = await hashFile(target, requestSignal);
                if (currentHash !== beforeHash)
                    throw new AcpFileFailure('concurrent-change', 'concurrent file change');
            }
            assertNotAborted(requestSignal);
            if (beforeHash === null) {
                // Publish the complete file without replacing a path created since
                // lstat. Another existence check before rename would still race.
                try {
                    await abortable(fs.promises.link(temp, target), requestSignal);
                }
                catch (error) {
                    if (error.code === 'EEXIST')
                        throw new AcpFileFailure('concurrent-change', 'concurrent file change');
                    throw error;
                }
                // The target is committed; cleanup failure must not invite a retry.
                await fs.promises.rm(temp, { force: true }).catch(() => { });
            }
            else {
                await abortable(rename(temp, target), requestSignal);
            }
            await emitCompleted(options, {
                operation: 'write',
                path: target,
                bytes: bytes.byteLength,
                beforeHash,
                afterHash: hash(bytes),
                outcome: 'ok',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
            });
            return {};
        }
        catch (error) {
            if (requestSignal.aborted)
                void fs.promises.rm(temp, { force: true }).catch(() => { });
            else
                await fs.promises.rm(temp, { force: true }).catch(() => { });
            const concurrent = error instanceof AcpFileFailure && error.reason === 'concurrent-change';
            await emit(options.audit, {
                operation: 'write',
                path: target,
                bytes: bytes.byteLength,
                beforeHash,
                afterHash: null,
                outcome: requestSignal.aborted
                    ? abortOutcome(requestSignal, timeoutSignal)
                    : concurrent
                        ? 'concurrent-change'
                        : 'error',
                acpSessionId: params.sessionId,
                profileId: options.profileId,
            });
            throw new Error(`ACP fs/write_text_file failed for ${target}: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
    return { readTextFile, writeTextFile, dispose: () => lifecycle.abort() };
}
//# sourceMappingURL=filesystem.js.map