import { isDeepStrictEqual } from 'node:util';
import { LlmError } from '@deepseek-ai/dsh-llm';
import { AcpLocalSettlementError } from "./local-settlement.js";
import { StreamHandoff } from "./stream-handoff.js";
// DSH also routes background requests (titles, reports and reviews) to model providers.
// Reject them before reading a session and again before a queued call starts execution.
export function assertConversationRequest(options) {
    if (options.purpose !== undefined)
        throw LlmError.fromFailure({
            message: 'This ACP Agent cannot run auxiliary DSH model requests.',
            code: 'ACP_AUXILIARY_CALL',
        });
}
export class SteeringFailure extends Error {
    cause;
    remoteRequestSent;
    constructor(cause, remoteRequestSent) {
        super(cause instanceof Error ? cause.message : String(cause));
        this.cause = cause;
        this.remoteRequestSent = remoteRequestSent;
        this.name = 'SteeringFailure';
    }
}
export function abortReason(signal) {
    return signal.reason ?? new DOMException('Aborted', 'AbortError');
}
export async function awaitWithSignal(promise, signal) {
    let onAbort;
    const aborted = new Promise((_, reject) => {
        onAbort = () => reject(abortReason(signal));
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted)
            onAbort();
    });
    try {
        return await Promise.race([promise, aborted]);
    }
    finally {
        if (onAbort !== undefined)
            signal.removeEventListener('abort', onAbort);
    }
}
export async function waitForBindingSettlement(settlements, sink, profileId, sessionId, signal) {
    signal.throwIfAborted();
    const existing = settlements.settlePending(sessionId, sink, profileId);
    try {
        await awaitWithSignal(existing, signal);
    }
    catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof AcpLocalSettlementError))
            throw error;
        await settlements.wait(sessionId, signal);
    }
    signal.throwIfAborted();
}
/** One active stream per session. Drain or resume its exact owner before admitting another segment. */
export class ProfileStreamDispatch {
    handoffs;
    recovery;
    host;
    constructor(handoffs, recovery, host) {
        this.handoffs = handoffs;
        this.recovery = recovery;
        this.host = host;
    }
    async *stream(options, generation, confirmedSwitch) {
        assertConversationRequest(options);
        const key = String(options.sessionId ?? '');
        if (key.length > 0) {
            const session = this.host.session(key);
            const sessionOwner = session === undefined ? undefined : (session.identity ?? session);
            await this.host.settle(key, sessionOwner, options.signal);
        }
        this.recovery.assertDispatchable(key);
        const carry = [];
        let owner = this.handoffs.get(key);
        const retire = async (candidate, collectRemainder = false) => {
            try {
                await candidate.stream.drain();
                if (collectRemainder)
                    carry.push(...candidate.stream.takeRemainder());
            }
            finally {
                this.detach(key, candidate);
            }
        };
        if (owner?.stream.closing) {
            await retire(owner);
            owner = undefined;
        }
        if (owner !== undefined) {
            if (!owner.stream.suspended)
                throw LlmError.fromFailure({ message: 'ACP stream is already active', code: 'ACP_PROMPT_ALREADY_ACTIVE' });
            const sameToolDirectory = isDeepStrictEqual(owner.options.tools, options.tools) &&
                owner.toolDirectoryKey === this.host.mcpKey?.(key, options.tools);
            const compatible = owner.generation === generation &&
                owner.options.provider === options.provider &&
                owner.options.model === options.model &&
                owner.options.reasoningEffort === options.reasoningEffort &&
                sameToolDirectory &&
                owner.options.signal?.aborted !== true &&
                options.signal?.aborted !== true &&
                options.purpose === undefined;
            let resumed = false;
            try {
                resumed = compatible && (await owner.stream.resume?.(options)) === true;
            }
            catch (error) {
                const localFailure = error instanceof SteeringFailure && !error.remoteRequestSent;
                if (localFailure && error.cause instanceof LlmError && error.cause.code === 'ACP_SESSION_CWD_UNAVAILABLE') {
                    throw error.cause;
                }
                if (!localFailure) {
                    await this.recovery.unconfirmedSteering(key, options.provider);
                    await retire(owner).catch(() => undefined);
                }
                throw LlmError.fromFailure({ message: error instanceof Error ? error.message : String(error), code: 'ACP_STEERING_FAILED' }, {
                    cause: error,
                });
            }
            if (!resumed) {
                await retire(owner, true);
                owner = undefined;
            }
        }
        if (owner === undefined) {
            const stream = new StreamHandoff();
            // Capture admission identity now: resolving both keys after a reload
            // would compare the new registrations to themselves and permit stale steering.
            owner = {
                stream,
                generation,
                options,
                waitingForLaunchControls: true,
                toolDirectoryKey: this.host.mcpKey?.(key, options.tools),
            };
            const indices = new Map();
            for (const chunk of carry) {
                if (chunk.type === 'finish') {
                    // Cancellation is expected when replacing an idle/changed route.
                    // Provider failures and limits must never become a successful retry.
                    if (chunk.reason.kind === 'stop' || chunk.reason.kind === 'aborted')
                        continue;
                    yield chunk;
                    return;
                }
                if ('index' in chunk) {
                    if (!indices.has(chunk.index))
                        indices.set(chunk.index, indices.size);
                    yield { ...chunk, index: indices.get(chunk.index) };
                }
                else
                    yield chunk;
            }
            stream.attach(this.host.execute(options, generation, stream, indices.size, confirmedSwitch));
            this.handoffs.set(key, owner);
            const captured = owner;
            const cleanup = async (abandonSettlementWait = false) => {
                if (this.handoffs.get(key) !== captured || !stream.suspended)
                    return;
                try {
                    if (abandonSettlementWait)
                        await stream.drainAfterAbandon();
                    else
                        await stream.drain();
                }
                finally {
                    this.detach(key, captured);
                }
            };
            const view = this.host.session(key);
            const offEnd = view?.watchTurnEnd?.(() => {
                void cleanup(true).catch(() => {
                    try {
                        this.host.log?.('ACP suspended stream cleanup failed');
                    }
                    catch {
                        /* cleanup diagnostics are best effort */
                    }
                });
            });
            const offRoute = view?.watchRouteChange?.(options.provider, () => cleanup(true));
            owner.off = () => {
                try {
                    offEnd?.();
                }
                finally {
                    offRoute?.();
                }
            };
        }
        const segment = owner.stream.segment()[Symbol.asyncIterator]();
        try {
            for (;;) {
                const next = await segment.next();
                if (next.done)
                    break;
                yield next.value;
                if (next.value.type === 'finish')
                    await owner.stream.acknowledgeTerminalFinish();
            }
        }
        finally {
            try {
                await segment.return?.(undefined);
            }
            finally {
                if (!owner.stream.suspended)
                    this.detach(key, owner);
            }
        }
    }
    detach(key, owner) {
        try {
            owner.off?.();
        }
        catch {
            try {
                this.host.log?.('ACP stream listener cleanup failed');
            }
            catch {
                /* listener cleanup diagnostics must not block owner retirement */
            }
        }
        finally {
            if (this.handoffs.get(key) === owner)
                this.handoffs.delete(key);
        }
    }
}
//# sourceMappingURL=profile-stream-dispatch.js.map