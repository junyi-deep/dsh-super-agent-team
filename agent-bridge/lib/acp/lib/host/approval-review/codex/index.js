import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { ApprovalReviewError } from "../../../contract/approval-review.js";
import { isCodexReviewModel, isLocalCodexReviewProfile } from "../../../contract/codex-review.js";
import { stopSubprocess } from "../../../runtime/process/cleanup.js";
import { IsolatedCliReviewer } from "../isolated-cli.js";
import { reviewJsonLines } from "../review-json-lines.js";
import { isReviewEnvironmentKey, privateReviewSubprocess } from "../subprocess.js";
import { reviewConversation } from "./protocol.js";
const unavailable = () => new ApprovalReviewError('unverified-reviewer');
/** Let the configured CLI use its own login. Never import an unrelated parent key or loader override. */
function codexEnvironment(profile) {
    const home = profile.env.HOME ?? process.env.HOME ?? homedir();
    const env = { HOME: home };
    const root = profile.env.CODEX_HOME ?? process.env.CODEX_HOME;
    if (root !== undefined)
        env.CODEX_HOME = root;
    for (const key of ['CODEX_PATH', 'CODEX_CONFIG', 'MODEL_PROVIDER', 'DEFAULT_AUTH_REQUEST', 'OPENAI_BASE_URL']) {
        if (profile.env[key] ?? process.env[key])
            throw unavailable();
    }
    for (const [key, value] of Object.entries(profile.env)) {
        if (isReviewEnvironmentKey(key) || key === 'OPENAI_API_KEY' || key === 'CODEX_API_KEY')
            env[key] = value;
        else if (key !== 'HOME' && key !== 'CODEX_HOME')
            throw unavailable();
    }
    if (!isLocalCodexReviewProfile({ ...profile, env }) ||
        (env.PATH ?? process.env.PATH)?.split(':').some((dir) => !isAbsolute(dir)))
        throw unavailable();
    return env;
}
/** Each decision owns one fresh app server and one ephemeral, isolated thread. */
export class CodexReviewer extends IsolatedCliReviewer {
    accepts(request) {
        return isLocalCodexReviewProfile(request.profile) && isCodexReviewModel(request.model);
    }
    async run({ profile, model, beforeInference, inference, signal }, prompt) {
        const env = codexEnvironment(profile);
        const command = await this.subprocess.resolveExecutable(profile.command, env, signal);
        if (!isAbsolute(command))
            throw unavailable();
        const binary = await realpath(command);
        const cwd = await mkdtemp(join(await realpath(tmpdir()), 'dsh-acp-codex-review-'));
        try {
            signal.throwIfAborted();
            const handle = privateReviewSubprocess(this.subprocess).spawn({
                argv: [binary, 'cli', 'app-server', '--stdio', '--disable', 'plugins', '--disable', 'apps'],
                cwd,
                env,
                signal,
                graceMs: 500,
            });
            void handle.done.catch(() => { });
            handle.stderr?.on('error', () => { }).resume();
            handle.stdin?.on('error', () => handle.stdout?.destroy(unavailable()));
            try {
                if (!handle.stdin || !handle.stdout)
                    throw unavailable();
                const frames = reviewJsonLines(handle.stdout, signal);
                try {
                    return await reviewConversation(frames, handle.stdin, cwd, model, prompt, beforeInference, inference);
                }
                finally {
                    await frames.return(undefined);
                }
            }
            finally {
                if (!(await stopSubprocess(handle, { eofGraceMs: 300, exitWaitMs: 2000, warn: this.warn })))
                    throw unavailable();
            }
        }
        finally {
            await rm(cwd, { recursive: true, force: true });
        }
    }
}
//# sourceMappingURL=index.js.map