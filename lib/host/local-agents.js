import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
export const bridges = new Map([
    ['claude-agent-acp', { cli: 'claude', variable: 'CLAUDE_CODE_EXECUTABLE' }],
    ['codex-acp', { cli: 'codex', variable: 'CODEX_PATH' }],
    ['pi-acp', { cli: 'pi', variable: 'PI_ACP_PI_COMMAND' }],
]);
function value(env, name) {
    if (process.platform !== 'win32')
        return env[name];
    const key = Object.keys(env).find((k) => k.toUpperCase() === name);
    return key ? env[key] : undefined;
}
// Search absolute PATH entries only. Never resolve a bare agent name against
// the project working directory, even when running a bridge on Windows.
export function cliCandidates(cli, command, path, windows = process.platform === 'win32') {
    const { delimiter, dirname, isAbsolute, join } = windows ? win32 : posix;
    if (!isAbsolute(command) && /[\/\\]/.test(command))
        return [];
    const paths = isAbsolute(command)
        ? [command]
        : path
            .split(delimiter)
            .map((s) => s.replace(/^"(.*)"$/, '$1'))
            .filter(isAbsolute)
            .map((dir) => join(dir, command));
    if (!windows)
        return paths;
    return paths.flatMap((file) => {
        // Claude's SDK spawns a native executable, including for the global npm installation.
        if (cli === 'claude') {
            const native = /\.exe$/i.test(file) ? file : file + '.exe';
            if (command !== cli)
                return [native];
            return [
                native,
                join(dirname(file), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
            ];
        }
        if (/\.(exe|cmd|bat|com)$/i.test(file))
            return [file];
        return ['.exe', '.cmd', '.bat', '.com'].map((ext) => file + ext);
    });
}
export async function findCli({ cli, variable }, env, host = process.env) {
    const read = (name) => value(env, name) ?? value(host, name);
    for (const file of cliCandidates(cli, read(variable) || cli, read('PATH') ?? '')) {
        try {
            if (!(await stat(file)).isFile())
                continue;
            await access(file, constants.X_OK);
            return file;
        }
        catch {
            // Missing or inaccessible commands are not usable.
        }
    }
}
export async function scanAgents(agents) {
    const checks = Object.entries(agents).flatMap(([id, agent]) => {
        const bridge = bridges.get(agent.command);
        return bridge ? [findCli(bridge, agent.env).then((path) => ({ id, cli: bridge.cli, found: !!path }))] : [];
    });
    return Promise.all(checks);
}
//# sourceMappingURL=local-agents.js.map