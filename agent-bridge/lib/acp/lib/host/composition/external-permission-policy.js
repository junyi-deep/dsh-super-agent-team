import { Service } from '@deepseek-ai/cordis';
import { scopeTarget } from '@deepseek-ai/dsh-scope';
import { readExternalPolicyDecision, } from "../../contract/permission-policy.js";
function freezeFacts(value) {
    if (value === null || typeof value !== 'object' || Object.isFrozen(value))
        return;
    // ACP facts are JSON. Mutable built-ins such as Map remain mutable after
    // Object.freeze(), so reject them instead of claiming an immutable snapshot.
    const prototype = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('ACP permission facts must contain only JSON objects and arrays');
    }
    Object.freeze(value);
    for (const child of Object.values(value))
        freezeFacts(child);
}
function snapshot(facts) {
    const cloned = structuredClone(facts);
    freezeFacts(cloned);
    return cloned;
}
/**
 * Host-local dispatch only. The existing permission handler owns asked/decided
 * audit, response mapping, and complete human fallback; this service owns no
 * authorization state or persistence.
 */
export default class AcpPermissionPolicy extends Service {
    accepting = true;
    lifetime = new AbortController();
    active = new Set();
    constructor(ctx) {
        super(ctx, 'acpPermissionPolicy');
        ctx.effect(() => async () => {
            this.accepting = false;
            this.lifetime.abort();
            // Callers are cancelled immediately. Providers must observe the signal
            // and settle; an in-process callback cannot safely be forcibly killed.
            await Promise.allSettled([...this.active]);
        }, 'dsh-acp: drain registered permission policies');
    }
    evaluate(request, onChainEnd) {
        return this.dispatch('dsh-acp/permission-policy', request, onChainEnd);
    }
    evaluateBinary(request, onChainEnd) {
        return this.dispatch('dsh-acp/binary-permission-policy', request, onChainEnd);
    }
    evaluateElicitation(request, onChainEnd) {
        return this.run(request.signal, (signal) => {
            const input = Object.freeze({
                agent: request.agent,
                profile: request.profile,
                requestId: request.requestId,
                dshTool: snapshot(request.dshTool),
                params: snapshot(request.params),
                toolCall: snapshot(request.toolCall),
                signal,
            });
            return () => this.ctx.waterfall(scopeTarget(input.agent, input.agent), 'dsh-acp/elicitation-permission-policy', input, async () => {
                onChainEnd?.();
                return 'not-applicable';
            });
        });
    }
    hasPreToolPolicy(agent) {
        return (this.accepting &&
            this.ctx.events.dispatch('waterfall', [scopeTarget(agent, agent), 'dsh-acp/pre-tool-policy']).length > 0);
    }
    async evaluatePreTool(request) {
        const result = await this.run(request.signal, (signal) => {
            const input = Object.freeze({
                agent: request.agent,
                profile: request.profile,
                params: snapshot(request.params),
                signal,
            });
            return () => this.ctx.waterfall(scopeTarget(input.agent, input.agent), 'dsh-acp/pre-tool-policy', input, async () => 'not-applicable');
        });
        if (result === 'not-applicable' || result === 'cancelled')
            return result;
        return typeof result === 'object' &&
            result.decision === 'deny-once' &&
            typeof result.reason === 'string' &&
            result.reason.trim()
            ? { decision: 'deny-once', reason: result.reason }
            : 'failed';
    }
    dispatch(event, request, onChainEnd) {
        return this.run(request.signal, (signal) => {
            const input = Object.freeze({
                agent: request.agent,
                requestId: request.requestId,
                profile: request.profile,
                ...(request.dshTool && {
                    dshTool: Object.freeze({
                        name: request.dshTool.name,
                        ...(request.dshTool.team && { team: Object.freeze({ ...request.dshTool.team }) }),
                    }),
                }),
                params: snapshot(request.params),
                signal,
            });
            return () => this.ctx.waterfall(scopeTarget(input.agent, input.agent), event, input, async () => {
                // Public next() consumers continue to receive the documented literal.
                onChainEnd?.();
                return 'not-applicable';
            });
        });
    }
    run(requestSignal, capture) {
        if (!this.accepting || requestSignal?.aborted)
            return Promise.resolve('cancelled');
        const signal = AbortSignal.any([this.lifetime.signal, ...(requestSignal ? [requestSignal] : [])]);
        let dispatch;
        try {
            // Snapshot before yielding. A caller may retain and change the original facts.
            dispatch = capture(signal);
        }
        catch {
            return Promise.resolve(signal.aborted ? 'cancelled' : 'failed');
        }
        const result = Promise.withResolvers();
        const abort = () => result.resolve('cancelled');
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted)
            abort();
        const settled = Promise.resolve()
            .then(async () => {
            if (signal.aborted)
                return 'cancelled';
            const decision = await dispatch();
            const parsed = readExternalPolicyDecision(decision);
            return parsed.reason === undefined ? parsed.decision : parsed;
        })
            .catch(() => 'failed')
            .then((decision) => {
            result.resolve(signal.aborted ? 'cancelled' : decision);
        })
            .finally(() => {
            signal.removeEventListener('abort', abort);
            this.active.delete(settled);
        });
        this.active.add(settled);
        return result.promise;
    }
}
//# sourceMappingURL=external-permission-policy.js.map