var __addDisposableResource = (this && this.__addDisposableResource) || function (env, value, async) {
    if (value !== null && value !== void 0) {
        if (typeof value !== "object" && typeof value !== "function") throw new TypeError("Object expected.");
        var dispose, inner;
        if (async) {
            if (!Symbol.asyncDispose) throw new TypeError("Symbol.asyncDispose is not defined.");
            dispose = value[Symbol.asyncDispose];
        }
        if (dispose === void 0) {
            if (!Symbol.dispose) throw new TypeError("Symbol.dispose is not defined.");
            dispose = value[Symbol.dispose];
            if (async) inner = dispose;
        }
        if (typeof dispose !== "function") throw new TypeError("Object not disposable.");
        if (inner) dispose = function() { try { inner.call(this); } catch (e) { return Promise.reject(e); } };
        env.stack.push({ value: value, dispose: dispose, async: async });
    }
    else if (async) {
        env.stack.push({ async: true });
    }
    return value;
};
var __disposeResources = (this && this.__disposeResources) || (function (SuppressedError) {
    return function (env) {
        function fail(e) {
            env.error = env.hasError ? new SuppressedError(e, env.error, "An error was suppressed during disposal.") : e;
            env.hasError = true;
        }
        var r, s = 0;
        function next() {
            while (r = env.stack.pop()) {
                try {
                    if (!r.async && s === 1) return s = 0, env.stack.push(r), Promise.resolve().then(next);
                    if (r.dispose) {
                        var result = r.dispose.call(r.value);
                        if (r.async) return s |= 2, Promise.resolve(result).then(next, function(e) { fail(e); return next(); });
                    }
                    else s |= 1;
                }
                catch (e) {
                    fail(e);
                }
            }
            if (s === 1) return env.hasError ? Promise.reject(env.error) : Promise.resolve();
            if (env.hasError) throw env.error;
        }
        return next();
    };
})(typeof SuppressedError === "function" ? SuppressedError : function (error, suppressed, message) {
    var e = new Error(message);
    return e.name = "SuppressedError", e.error = error, e.suppressed = suppressed, e;
});
import { currentProjections } from "../composition/current-projections.js";
import { HarnessError } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { hostLocale } from "../composition/host-locale.js";
function allowsLocal(hosts) {
    return hosts.some((host) => host.kind === 'local');
}
// The service accepts only live Sessions. Read the host-only, schema-checked
// projection without attaching a cold source. In v3, null means local-only.
function coldAllowsLocal(data) {
    const cut = data.getStates(['execHostPolicy']);
    const meta = cut.meta.execHostPolicy;
    if (!meta?.registered || meta.stateVersion !== 3 || meta.error || meta.seq !== cut.asOfSeq)
        return false;
    const state = cut.states.execHostPolicy;
    return !!state && (state.allowed === null || allowsLocal(state.allowed));
}
/** A workspace locates the chat locally even when its tools run on SSH.
 * A new independent chat does not inherit that selection. Only allow
 * automatic delivery when neither endpoint requires a host decision. */
export function hasLocalToolHost(ctx, subject, cold) {
    try {
        const session = typeof subject === 'string' ? ctx.get('sessions', false)?.get(SessionId(subject)) : subject;
        const directories = ctx.get('workingDirectory', false);
        const policy = ctx.get('execHostPolicy', false);
        const registry = ctx.get('sessionProjections', false);
        const observed = session ?? cold;
        if (session) {
            if (policy) {
                if (policy.currentHost(session).kind !== 'local' || !allowsLocal(policy.allowedHosts(session)))
                    return false;
            }
            else if (directories?.host?.(session) !== undefined)
                return false;
        }
        else {
            if (cold && cold.header.id !== subject)
                return false;
            if (policy && (!registry || !cold || !coldAllowsLocal(cold)))
                return false;
        }
        if (registry && observed) {
            const view = currentProjections(registry, observed, ['workingDirectoryHost', 'acpExecution']);
            return view?.workingDirectoryHost === null && !!view.acpExecution && !view.acpExecution.legacyToolEnvironment;
        }
        return !!session || (!policy && !directories?.host);
    }
    catch {
        return false;
    }
}
/** Retain projections only for sources that went cold while the task was queued.
 * Callers check both endpoints synchronously after the last read, so a remounted
 * Session or a policy change during another observation takes precedence. */
export async function observeColdSources(ctx, ids, signal) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        const observations = __addDisposableResource(env_1, new DisposableStack(), false);
        const data = new Map();
        try {
            for (const source of new Set(ids)) {
                const id = SessionId(source);
                if (ctx.get('sessions', false)?.get(id))
                    continue;
                const cut = observations.use(await ctx.sessionQuery.observeSession(id, { signal, projectionMode: 'none' }));
                if (cut.header.id !== id || cut.header.origin === 'subagent')
                    throw transferHostError(ctx);
                data.set(source, cut.data);
            }
        }
        catch {
            signal.throwIfAborted();
            throw transferHostError(ctx);
        }
        const leases = observations.move();
        return {
            check(source, target) {
                signal.throwIfAborted();
                const sessions = ctx.get('sessions', false);
                if (sessions?.get(target.id) !== target ||
                    (!data.has(source) && !sessions.get(SessionId(source))) ||
                    !hasLocalToolHost(ctx, target) ||
                    !hasLocalToolHost(ctx, source, data.get(source)))
                    throw transferHostError(ctx);
            },
            [Symbol.dispose]() {
                leases.dispose();
            },
        };
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
export function transferHostError(ctx) {
    return new HarnessError(hostLocale(ctx)?.toLowerCase().startsWith('zh')
        ? '未自动发送任务。请确认两个会话都允许使用本机并已选中本机。使用远程主机时，请在目标会话中手动发送。'
        : 'The task was not sent. Check that both sessions allow and select the local machine. For remote hosts, send the task manually in the destination.', 'ACP_SESSION_EXECUTION_HOST');
}
//# sourceMappingURL=execution-host.js.map