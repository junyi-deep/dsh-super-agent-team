import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { cleanReport } from './delegations.js';
export const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sourceKey = (agent, nativeId) => digest([agent, nativeId]);
const maxText = 12000;
const maxLine = 2 * 1024 * 1024;
const maxFiles = 2000;
// Only text blocks cross the boundary. In particular do not recurse into tool
// results, model metadata, thinking blocks, image descriptions or attachments.
export function visibleText(text) {
    const value = text.trim().replace(/^## Referenced chats with Codex:[\s\S]*?\n## My request:\s*/, '');
    if (/^(?:# AGENTS\.md\b|## Referenced chats with Codex:|<(?:(?:environment|developer|app|guardian)[_-]|system[-_]|ide_|command-|local-command-|task-notification|subagent_notification|user-prompt-submit-hook|attachment|file\b|image\b|skill\b|send_user_message)|This session is being continued from a previous conversation)/i.test(value))
        return '';
    return cleanReport(value
        .replace(/<(think|thinking|reasoning|system-reminder|tool_result|attachment|file)(?: [^>]*)?>[\s\S]*?(?:<\/\1>|$)/gi, '')
        .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g, '[已隐藏]')
        .replace(/(?:data:[^,\s]*;base64,|data:application\/)[a-zA-Z0-9+/=,.;-]+/gi, '[附件]')
        .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[已隐藏]@')
        .replace(/\b(?:sk-[\w.-]{8,}|gh[pousr]_[\w-]{8,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g, '[已隐藏]')
        .replace(/(\b(?:authorization|cookie|set-cookie)\s*:\s*)[^\n]+/gi, '$1[已隐藏]')
        .replace(/((?:\b(?:bearer|basic)\s+|(?:\b(?:[a-z0-9_-]*(?:api[_-]?key|token|password|secret|authorization|cookie)|passwd|pwd|key|signature)\b|密钥|密码|令牌)["']?\s*[=:：]\s*["'\x60]?))[^\s,"'\x60;]+/gi, '$1[已隐藏]')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '')
        .trim());
}
class Transcript {
    title = '';
    size = 0;
    messages = [];
    truncated = false;
    add(role, text) {
        if (role !== 'user' && role !== 'assistant')
            return;
        let safe = visibleText(text);
        if (!safe)
            return;
        if (!this.title && role === 'user')
            this.title = safe.replace(/\s+/g, ' ').slice(0, 90);
        if (safe.length > maxText / 2) {
            safe = safe.slice(0, maxText / 2 - 1) + '…';
            this.truncated = true;
        }
        this.messages.push({ role, text: safe });
        this.size += safe.length;
        while (this.size > maxText || this.messages.length > 40) {
            this.size -= this.messages.shift().text.length;
            this.truncated = true;
        }
    }
    file(path, agent, nativeId, workspace, updated) {
        if (!this.title ||
            !this.messages.length ||
            !/^[a-zA-Z0-9_-]{1,128}$/.test(nativeId) ||
            /^(?:sk-|gh[pousr]_|github_pat_|AKIA)/i.test(nativeId))
            return;
        return {
            path,
            title: this.title,
            updated,
            snapshot: {
                id: sourceKey(agent, nativeId),
                agent,
                nativeId,
                workspace,
                messages: this.messages,
                truncated: this.truncated,
            },
        };
    }
}
const object = (raw) => !!raw && typeof raw === 'object' && !Array.isArray(raw);
function blocks(raw, type) {
    if (typeof raw === 'string')
        return raw;
    if (!Array.isArray(raw))
        return '';
    return raw
        .flatMap((b) => object(b) && b.type === type && typeof b.text === 'string' && !b.synthetic && !b.ignored
        ? [visibleText(b.text)]
        : [])
        .filter(Boolean)
        .join('\n');
}
function project(roots, dir) {
    if (typeof dir !== 'string' || !isAbsolute(dir))
        return;
    return roots.get(resolve(dir));
}
export async function regular(path) {
    const stat = await lstat(path);
    return stat.isFile() && stat.nlink === 1 && (await realpath(path)) === path ? stat : undefined;
}
// The host assembles all paths from its own conventional roots. Neither a
// directory nor a filename is accepted over the RPC. Ignore oversized rows
// (e.g. embedded images), and never allocate an entire rollout file.
export async function* records(path, limit) {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await handle.stat();
        const disk = await regular(path);
        if (!disk || stat.ino !== disk.ino || stat.dev !== disk.dev || stat.size !== limit)
            return;
        const stream = handle.createReadStream({ encoding: 'utf8', autoClose: false, end: limit - 1 });
        let carry = '';
        let oversized = false;
        for await (const part of stream) {
            const lines = part.split('\n');
            for (const [index, chunk] of lines.entries()) {
                if (!oversized)
                    carry += chunk;
                if (carry.length > maxLine)
                    oversized = true;
                if (index === lines.length - 1)
                    break;
                if (oversized)
                    yield null;
                else if (carry)
                    yield carry;
                oversized = false;
                carry = '';
            }
        }
        if (carry)
            yield oversized ? null : carry;
    }
    finally {
        await handle.close();
    }
}
async function readJsonl(path, agent, roots) {
    const stat = await regular(path);
    if (!stat || stat.size === 0)
        return;
    if (stat.size > 192 * 1024 * 1024)
        throw new Error('history file size limit');
    const transcript = new Transcript();
    const legacy = new Transcript();
    // Pi writes several branches to one file. The newest entry determines the
    // current leaf. Read only its ancestry, never an abandoned sibling branch.
    const tree = new Map();
    let leaf = null;
    let nativeId;
    let workspace;
    for await (const line of records(path, stat.size)) {
        if (line === null) {
            transcript.truncated = legacy.truncated = true;
            continue;
        }
        // Skip tool traces without deserializing their often large arguments.
        if (agent === 'codex' &&
            !/"type":\s*"(session_meta|message|agent_message|user_message)"/.test(line.slice(0, 512)))
            continue;
        let row;
        try {
            row = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!object(row))
            continue;
        if (agent === 'claude') {
            if (row.type !== 'user' && row.type !== 'assistant')
                continue;
            if (row.isSidechain ||
                row.isMeta ||
                row.isApiErrorMessage ||
                row.toolUseResult ||
                row.isCompactSummary ||
                row.isVisibleInTranscriptOnly)
                continue;
            if (!object(row.message) || row.message.role !== row.type)
                continue;
            if (typeof row.sessionId !== 'string')
                continue;
            const current = project(roots, row.cwd);
            if (!current || (workspace && current !== workspace) || (nativeId && row.sessionId !== nativeId))
                return;
            workspace = current;
            nativeId = row.sessionId;
            transcript.add(row.type, blocks(row.message.content, 'text'));
        }
        else if (agent === 'pi') {
            if (row.type === 'session' && typeof row.id === 'string') {
                if (nativeId)
                    return;
                workspace = project(roots, row.cwd);
                if (!workspace)
                    return;
                nativeId = row.id;
            }
            else if (nativeId &&
                typeof row.id === 'string' &&
                (typeof row.parentId === 'string' || row.parentId === null)) {
                if (tree.has(row.id) || tree.size >= 100_000)
                    return;
                const entry = { parent: row.parentId };
                if (row.type === 'message' &&
                    object(row.message) &&
                    (row.message.role === 'user' || row.message.role === 'assistant')) {
                    const text = blocks(row.message.content, 'text');
                    if (text)
                        entry.message = { role: row.message.role, text };
                }
                leaf = row.id;
                tree.set(leaf, entry);
            }
            else if (nativeId && row.type === 'message' && object(row.message)) {
                transcript.add(row.message.role, blocks(row.message.content, 'text'));
            }
        }
        else if (agent === 'codex' && object(row.payload)) {
            const m = row.payload;
            if (row.type === 'session_meta' && typeof m.id === 'string') {
                if (m.parent_thread_id || (object(m.source) && m.source.subagent))
                    return;
                const current = project(roots, m.cwd);
                if (!current || (workspace && current !== workspace) || (nativeId && m.id !== nativeId))
                    return;
                workspace = current;
                nativeId = m.id;
            }
            else if (nativeId && row.type === 'response_item' && m.type === 'message') {
                if (m.phase && m.phase !== 'final_answer')
                    continue;
                if (m.role === 'user' || m.role === 'assistant')
                    transcript.add(m.role, blocks(m.content, m.role === 'user' ? 'input_text' : 'output_text'));
            }
            else if (nativeId && row.type === 'event_msg' && typeof m.message === 'string') {
                if (m.type === 'user_message')
                    legacy.add('user', m.message);
                if (m.type === 'agent_message' && (!m.phase || m.phase === 'final_answer'))
                    legacy.add('assistant', m.message);
            }
        }
    }
    if (!nativeId || !workspace)
        return;
    if (leaf) {
        const active = [];
        while (leaf) {
            const entry = tree.get(leaf);
            if (!entry)
                return;
            if (entry.message)
                active.push(entry.message);
            tree.delete(leaf);
            leaf = entry.parent;
        }
        for (const { role, text } of active.reverse())
            transcript.add(role, text);
    }
    return (transcript.title ? transcript : legacy).file(path, agent, nativeId, workspace, stat.mtimeMs);
}
async function readOpenCode(path, roots, only) {
    if (!(await regular(path)))
        return [];
    for (const suffix of ['-wal', '-shm', '-journal']) {
        const sibling = path + suffix;
        if ((await lstat(sibling).catch(() => undefined)) && !(await regular(sibling)))
            return [];
    }
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
    try {
        db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
        const sessions = db
            .prepare('SELECT id,directory,time_updated FROM session WHERE parent_id IS NULL AND time_archived IS NULL ORDER BY time_updated DESC LIMIT ?')
            .all(maxFiles);
        const messages = db.prepare("SELECT json_extract(m.data,'$.role') role,json_extract(p.data,'$.text') text FROM message m JOIN part p ON p.message_id=m.id AND p.session_id=m.session_id WHERE m.session_id=? AND json_extract(p.data,'$.type')='text' AND NOT coalesce(json_extract(p.data,'$.synthetic'),0) AND NOT coalesce(json_extract(p.data,'$.ignored'),0) AND NOT coalesce(json_extract(m.data,'$.summary'),0) ORDER BY m.time_created,m.id,p.time_created,p.id");
        const files = [];
        for (const row of sessions) {
            const workspace = project(roots, row.directory);
            if (!workspace ||
                typeof row.id !== 'string' ||
                (only && row.id !== only) ||
                typeof row.time_updated !== 'number')
                continue;
            const transcript = new Transcript();
            for (const m of messages.iterate(row.id))
                if (typeof m.text === 'string')
                    transcript.add(m.role, m.text);
            const file = transcript.file(path, 'opencode', row.id, workspace, row.time_updated);
            if (file)
                files.push(file);
        }
        return files;
    }
    finally {
        db.close();
    }
}
export async function reread(file, roots) {
    const { agent, nativeId } = file.snapshot;
    return agent === 'opencode'
        ? (await readOpenCode(file.path, roots, nativeId))[0]
        : readJsonl(file.path, agent, roots);
}
const sources = [
    ['claude', '.claude/projects', 1],
    ['pi', '.pi/agent/sessions', 1],
    ['codex', '.codex/sessions', 3],
    ['codex', '.codex/archived_sessions', 0],
];
export async function scanHistory(home, roots) {
    const files = new Map();
    const warnings = new Set();
    if (!roots.size)
        return { files, warning: '请先在 DSH 添加工作区' };
    const dir = await realpath(home);
    function add(file) {
        if (file && file.updated > (files.get(file.snapshot.id)?.updated ?? -1))
            files.set(file.snapshot.id, file);
    }
    let remaining = maxFiles;
    const checkError = (e) => {
        if (!object(e) || e.code !== 'ENOENT')
            warnings.add('部分本机记录无法读取');
    };
    async function walk(path, agent, depth) {
        if ((await realpath(path)) !== path)
            return;
        for await (const entry of await opendir(path)) {
            if (remaining <= 0) {
                warnings.add('已达到本次扫描的记录上限');
                return;
            }
            const file = join(path, entry.name);
            if (depth > 0 && entry.isDirectory())
                await walk(file, agent, depth - 1).catch(checkError);
            if (depth === 0 &&
                entry.isFile() &&
                entry.name.endsWith('.jsonl') &&
                !entry.name.startsWith('agent-')) {
                remaining--;
                await readJsonl(file, agent, roots).then(add, checkError);
            }
        }
    }
    for (const [agent, subdir, depth] of sources)
        await walk(join(dir, subdir), agent, depth).catch(checkError);
    try {
        for (const file of await readOpenCode(join(dir, '.local/share/opencode/opencode.db'), roots))
            add(file);
    }
    catch (e) {
        if (!object(e) || e.code !== 'ENOENT')
            warnings.add('OpenCode 本机数据库不可用');
    }
    return { files, warning: [...warnings].join(' · ') };
}
//# sourceMappingURL=history-files.js.map