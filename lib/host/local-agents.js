import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { basename, isAbsolute, posix, win32 } from 'node:path';
export const bridges = new Map([
    ['claude-agent-acp', { cli: 'claude', variable: 'CLAUDE_CODE_EXECUTABLE' }],
    ['codex-acp', { cli: 'codex', variable: 'CODEX_PATH' }],
    ['pi-acp', { cli: 'pi', variable: 'PI_ACP_PI_COMMAND' }],
]);
function value(env, name, windows = process.platform === 'win32') {
    if (!windows)
        return env[name];
    const key = Object.keys(env).find((k) => k.toUpperCase() === name);
    return key ? env[key] : undefined;
}
// A desktop process may have inherited PATH before a package manager was installed.
// Only use absolute, drive-qualified roots. Never add the workspace or a relative bin.
function absoluteWindows(path) {
    return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path);
}
export function windowsPath(host) {
    const get = (key) => value(host, key, true);
    const paths = (get('PATH') ?? '').split(';').map((s) => s.replace(/^"(.*)"$/, '$1'));
    function add(key, ...parts) {
        const root = get(key);
        if (root && absoluteWindows(root))
            paths.push(win32.join(root, ...parts));
    }
    add('USERPROFILE', '.local', 'bin');
    add('APPDATA', 'npm');
    add('NPM_CONFIG_PREFIX');
    add('PNPM_HOME');
    add('LOCALAPPDATA', 'pnpm');
    add('SCOOP', 'shims');
    add('USERPROFILE', 'scoop', 'shims');
    add('LOCALAPPDATA', 'Microsoft', 'WinGet', 'Links');
    add('LOCALAPPDATA', 'Microsoft', 'WindowsApps');
    add('USERPROFILE', '.bun', 'bin');
    add('USERPROFILE', '.opencode', 'bin');
    add('VOLTA_HOME', 'bin');
    add('LOCALAPPDATA', 'Volta', 'bin');
    add('PROGRAMFILES', 'nodejs');
    return [...new Set(paths.filter(absoluteWindows))].join(';');
}
export function cliCandidates(cli, command, path, windows = process.platform === 'win32') {
    const { delimiter, dirname, join } = windows ? win32 : posix;
    const isAbsolute = windows ? absoluteWindows : posix.isAbsolute;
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
        // The upstream OpenCode launcher validates its npm shim before using it.
        return (cli === 'opencode' ? ['.exe', '.cmd'] : ['.exe', '.cmd', '.bat', '.com']).map((ext) => file + ext);
    });
}
export async function findCli({ cli, variable, executable }, env, host = process.env) {
    const command = variable && (value(env, variable) ?? value(host, variable));
    const path = value(env, 'PATH') ?? (process.platform === 'win32' ? windowsPath(host) : (host.PATH ?? ''));
    for (const file of cliCandidates(cli, executable || command || cli, path)) {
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
        const native = agent.command === 'opencode' ||
            (isAbsolute(agent.command) && /^opencode(?:\.exe|\.cmd)?$/i.test(basename(agent.command)));
        const bridge = native ? { cli: 'opencode', executable: agent.command } : bridges.get(agent.command);
        return bridge
            ? [findCli(bridge, agent.env).then((path) => ({ id, cli: bridge.cli, found: !!path, path }))]
            : [];
    });
    return Promise.all(checks);
}
//# sourceMappingURL=local-agents.js.map