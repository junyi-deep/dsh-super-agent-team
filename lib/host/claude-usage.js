import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { regular, records } from './history-files.js';
// The ACP context meter counts occupied context, not cumulative tokens.
// Read only the exact local Claude session belonging to this workspace.
const cache = new Map();
export async function localClaudeUsage(root, sid, wid, cwd, home = homedir()) {
    try {
        const dbPath = join(root, 'sidecar.sqlite');
        if (!(await regular(dbPath)))
            return null;
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(dbPath, { readOnly: true, allowExtension: false });
        let id;
        try {
            const row = db
                .prepare('SELECT acp_session_id, payload FROM bindings WHERE dsh_session_id=? AND acp_provider_id=?')
                .get(sid, 'acp-claude');
            if (typeof row?.payload !== 'string' || typeof row.acp_session_id !== 'string')
                return null;
            const binding = JSON.parse(row.payload);
            id = row.acp_session_id;
            if (!/^[0-9a-f-]{36}$/i.test(id) ||
                binding.agentSessionId !== id ||
                binding.provider !== 'acp-claude' ||
                binding.executionHost !== 'local' ||
                binding.workspaceId !== wid ||
                binding.canonicalCwd !== resolve(cwd))
                return null;
        }
        finally {
            db.close();
        }
        const path = join(home, '.claude', 'projects', resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
        const stat = await regular(path);
        if (!stat || !stat.size || stat.size > 192 * 1024 * 1024)
            return null;
        const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs].join(':');
        const saved = cache.get(path);
        if (saved?.stamp === stamp)
            return saved.usage;
        const messages = new Map();
        for await (const line of records(path, stat.size)) {
            if (!line)
                return null;
            const row = JSON.parse(line);
            if (row.type !== 'assistant' || row.isSidechain || row.sessionId !== id || row.cwd !== cwd)
                continue;
            const { id: messageId, usage: u } = row.message ?? {};
            if (!u || typeof messageId !== 'string' || !messageId)
                continue;
            const usage = {
                input: u.input_tokens,
                read: u.cache_read_input_tokens ?? 0,
                write: u.cache_creation_input_tokens ?? 0,
                output: u.output_tokens,
            };
            if (!Object.values(usage).every((v) => Number.isSafeInteger(v) && v >= 0))
                return null;
            // Claude persists one row per content block, repeating the message usage.
            messages.set(messageId, usage);
        }
        if (!messages.size)
            return null;
        const total = { input: 0, read: 0, write: 0, output: 0 };
        for (const u of messages.values()) {
            for (const key of ['input', 'read', 'write', 'output'])
                total[key] += u[key];
        }
        if (cache.size >= 32)
            cache.delete(cache.keys().next().value);
        cache.set(path, { stamp, usage: total });
        return total;
    }
    catch {
        // Missing, rotated or partially written logs do not imply zero usage.
        return null;
    }
}
//# sourceMappingURL=claude-usage.js.map