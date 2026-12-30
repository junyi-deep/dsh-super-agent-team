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
import { tmpdir } from 'node:os';
import { addAbortListener } from 'node:events';
import { deadline } from '@deepseek-ai/dsh-timeout';
import { windowsAgentCommand } from "./windows-npm-launch.js";
import { stopSubprocess } from "./cleanup.js";
/** Drain both pipes to EOF, keeping only the start of their first nonblank line. */
async function versionLine(stream) {
    stream.setEncoding('utf8');
    let prefix = '';
    for await (const chunk of stream) {
        if (prefix.length < 200 && !prefix.includes('\n'))
            prefix = (prefix + chunk).trimStart().slice(0, 200);
    }
    return prefix.split('\n', 1)[0]?.trim() || null;
}
/** Optional fallback for an explicit recheck when this launch has no handshake version. */
export async function queryExecutableVersion(seam, command, searchEnv, lifetime) {
    const env_1 = { stack: [], error: void 0, hasError: false };
    try {
        if (lifetime.aborted)
            return null;
        const budget = __addDisposableResource(env_1, deadline(lifetime, 3000, 'ACP_VERSION_TIMEOUT'), false);
        let handle;
        try {
            const prefix = Array.isArray(command) ? command : await windowsAgentCommand(command, searchEnv, seam, budget.signal);
            handle = seam.spawn({
                argv: [...prefix, '--version'],
                env: searchEnv,
                cwd: tmpdir(),
                graceMs: 500,
                signal: budget.signal,
            });
        }
        catch {
            return null;
        }
        const done = handle.done.catch(() => null);
        const { stdin, stdout, stderr } = handle;
        const interrupted = Promise.withResolvers();
        const listener = addAbortListener(budget.signal, () => {
            interrupted.resolve(null);
            stdout?.destroy();
            stderr?.destroy();
        });
        let version = null;
        try {
            if (stdin && stdout && stderr) {
                stdin.on('error', () => { });
                stdin.end();
                const reply = await Promise.race([
                    Promise.all([done, versionLine(stdout), versionLine(stderr)]),
                    interrupted.promise,
                ]);
                if (reply?.[0]?.exitCode === 0 && reply[0].signal === null)
                    version = reply[1] ?? reply[2];
            }
        }
        catch {
            // A missing or interrupted diagnostic never supplies a version.
        }
        finally {
            listener[Symbol.dispose]();
        }
        const stopped = await stopSubprocess(handle, { eofGraceMs: 0, exitWaitMs: 1000 });
        return stopped && !budget.signal.aborted ? version : null;
    }
    catch (e_1) {
        env_1.error = e_1;
        env_1.hasError = true;
    }
    finally {
        __disposeResources(env_1);
    }
}
//# sourceMappingURL=executable-version.js.map