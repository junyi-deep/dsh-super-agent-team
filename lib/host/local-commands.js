import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { parse } from 'yaml';
import { commandName } from '../shared/native-command.js';
import { engine } from '../shared/schema.js';
// Only conventional Markdown locations. Configured paths, plugins and built-ins
// must come from the connected agent's own directory.
function sources(kernel, user) {
    const shared = ['.agents/skills', 'skill'];
    const claude = ['.claude/skills', 'skill'];
    switch (kernel) {
        case 'claude':
            return [claude, ['.claude/commands', 'command']];
        case 'codex':
            return user ? [shared, ['.codex/skills', 'skill']] : [shared];
        case 'opencode': {
            const dir = user ? '.config/opencode' : '.opencode';
            return [
                [dir + '/commands', 'command'],
                [dir + '/command', 'command'],
                [dir + '/skills', 'skill'],
                shared,
                claude,
            ];
        }
        case 'pi': {
            const dir = user ? '.pi/agent' : '.pi';
            return [[dir + '/prompts', 'command'], [dir + '/skills', 'skill'], shared];
        }
        default:
            return [];
    }
}
const info = (path) => lstat(path).catch(() => undefined);
// Never walk beyond the checkout to look for project configuration. Without
// a known root only the supplied working directory is a project location.
async function projectRoots(cwd, home) {
    const roots = [];
    for (let dir = cwd; dir !== home && dirname(dir) !== dir && roots.length < 12; dir = dirname(dir)) {
        roots.push(dir);
        const marker = await info(join(dir, '.git'));
        if (marker?.isFile() || marker?.isDirectory())
            return roots;
    }
    return [cwd];
}
async function sourceDirectory(base, relative) {
    let dir = base;
    for (const segment of relative.split('/')) {
        dir = join(dir, segment);
        if (!(await info(dir))?.isDirectory())
            return;
    }
    return dir;
}
async function metadata(path) {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1)
            return;
        // Stop once the header closes. Never infer a description from the body.
        const bytes = Buffer.alloc(8192);
        let end = 0;
        while (end < bytes.length && end < stat.size) {
            const { bytesRead } = await file.read(bytes, end, Math.min(512, bytes.length - end));
            if (!bytesRead)
                return;
            end += bytesRead;
            const prefix = bytes.toString('utf8', 0, end).replace(/^\uFEFF/, '');
            if (!/^---[ \t]*\r?\n/.test(prefix))
                return {};
            const header = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?(?:\n|$)/m.exec(prefix);
            if (!header || (header[0].length === prefix.length && !prefix.endsWith('\n') && end < stat.size))
                continue;
            const fields = parse(header[1], { maxAliasCount: 0, logLevel: 'error' }) ?? {};
            if (typeof fields === 'object' && !Array.isArray(fields))
                return fields;
            return;
        }
    }
    finally {
        await file.close();
    }
}
// Pi's noninteractive RPC does not load untrusted project resources. Consult
// only explicit decisions, nearest directory first. Never grant trust here.
async function piProjectTrusted(cwd, home) {
    const dir = await sourceDirectory(home, '.pi/agent');
    if (!dir)
        return false;
    const path = join(dir, 'trust.json');
    if (!(await info(path))?.isFile())
        return false;
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
            return false;
        const rules = JSON.parse((await file.readFile('utf8')).replace(/^\uFEFF/, ''));
        for (let root = await realpath(cwd);; root = dirname(root)) {
            const decision = rules[root];
            if (typeof decision === 'boolean')
                return decision;
            if (dirname(root) === root)
                return false;
        }
    }
    finally {
        await file.close();
    }
}
/** Best-effort local previews. A preview never grants permission to invoke a command. */
export async function localCommands(provider, cwd, home = homedir()) {
    const kernel = engine(provider);
    if (kernel === 'dsh' || !isAbsolute(cwd) || !(await info(cwd))?.isDirectory())
        return [];
    const rows = [];
    const seen = new Set();
    let remaining = 768;
    let files = 192;
    async function add(path, fallback, kind) {
        if (files-- <= 0)
            return;
        const fields = await metadata(path).catch(() => undefined);
        if (!fields)
            return;
        const skill = kind === 'skill';
        const id = skill && kernel !== 'opencode' ? (fields.name ?? fallback) : fallback;
        if (typeof id !== 'string' || id.includes('$') || commandName(id) !== id)
            return;
        const name = skill && kernel === 'codex' ? '$' + id : skill && kernel === 'pi' ? 'skill:' + id : id;
        if (commandName(name) !== name || seen.has(name))
            return;
        seen.add(name);
        // A local opt-out must also shadow a user-level namesake. Disabling
        // automatic model invocation still permits an explicit user invocation.
        const invocable = fields['user-invocable'];
        if ((invocable !== undefined && invocable !== true && invocable !== 'true') ||
            fields.disabled === true ||
            fields.enabled === false)
            return;
        const description = typeof fields.description === 'string'
            ? fields.description
                .replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ')
                .trim()
                .slice(0, 240)
            : '';
        if (skill && (kernel === 'codex' || kernel === 'pi') && !description)
            return;
        rows.push({ name, description, kind });
    }
    async function scan(dir, kind, parts) {
        if (kind === 'skill' && parts.length) {
            const file = join(dir, 'SKILL.md');
            const stat = await info(file);
            if (stat?.isFile())
                await add(file, parts.at(-1), kind);
            if (stat || kernel === 'claude')
                return;
        }
        for await (const entry of await opendir(dir)) {
            if (--remaining < 0 || files <= 0)
                return;
            if (entry.name.startsWith('.') || entry.name === 'node_modules')
                continue;
            const path = join(dir, entry.name);
            if (entry.isDirectory() && parts.length < 5 && (kind === 'skill' || kernel !== 'pi')) {
                await scan(path, kind, [...parts, entry.name]).catch(() => undefined);
            }
            else if (entry.isFile() && entry.name.endsWith('.md')) {
                if (kind === 'skill' &&
                    (parts.length || !['opencode', 'pi'].includes(kernel) || entry.name === 'SKILL.md'))
                    continue;
                await add(path, [...parts, entry.name.slice(0, -3)].join(kernel === 'claude' ? ':' : '/'), kind);
            }
        }
    }
    const project = kernel !== 'pi' || (await piProjectTrusted(cwd, home).catch(() => false));
    const roots = project ? await projectRoots(cwd, home) : [];
    if (home !== cwd && isAbsolute(home) && (await info(home))?.isDirectory())
        roots.push(home);
    for (const base of roots) {
        for (const [relative, kind] of sources(kernel, base === home)) {
            if (remaining <= 0 || files <= 0)
                break;
            if (kernel === 'pi' && base !== cwd && base !== home && relative !== '.agents/skills')
                continue;
            const dir = await sourceDirectory(base, relative);
            if (dir)
                await scan(dir, kind, []).catch(() => undefined);
        }
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
}
//# sourceMappingURL=local-commands.js.map