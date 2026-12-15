import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain';
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, sep } from 'node:path';
import { z } from 'zod';
import { parallelRequest, parallelRun, } from '../shared/parallel.js';
import { addTree, applyChanges, check, checkFiles, clean, exact, exists, fingerprint, head, ParallelError, removable, removeTree, reviewTree, tree, } from './parallel-git.js';
// The inverse patches are private, never accepted from a client or sent back
// on a list request. The DSH profile owns both the records and their lifetime.
const saved = parallelRun.extend({
    receipts: z.array(z.object({
        id: z.uuid(),
        files: z.array(z.object({ file: z.string(), before: z.string(), after: z.string(), patch: z.string() })),
    })),
});
const spec = defineDomain({
    name: 'super_agent_parallel',
    version: 1,
    tables: { runs: domainTable(saved) },
});
async function connect(ctx) {
    const store = await ctx.storageDomain.open(spec);
    return { table: store.table('runs'), close: () => store.close() };
}
function describe(err) {
    return err instanceof ParallelError ? err.message : '操作未完成，请检查工作目录权限和原生会话';
}
function update(c, out) {
    c.status = out?.status ?? 'unknown';
    c.note = out?.text.slice(-1200) || '未找到完整回执，请在独立会话中核对';
    c.tokens = out?.tokens ?? 0;
}
export class Parallel {
    ctx;
    host;
    signal;
    root;
    db;
    tail = Promise.resolve();
    handles = new Map();
    constructor(ctx, host, signal, root = join(homedir(), '.dsh-super-agent-team-parallel')) {
        this.ctx = ctx;
        this.host = host;
        this.signal = signal;
        this.root = root;
        signal.addEventListener('abort', () => {
            // Leave native turns alone. After restart, recover their original receipt
            // by run id. Never replay a prompt just because no callback survived.
            this.handles.clear();
            void this.tail.then(async () => (await this.db)?.close()).catch(() => { });
        }, { once: true });
    }
    queue(fn) {
        const result = this.tail.then(async () => {
            this.signal.throwIfAborted();
            this.db ??= connect(this.ctx).catch((e) => {
                this.db = undefined;
                throw e;
            });
            return fn((await this.db).table);
        });
        this.tail = result.then(() => { }, () => { });
        return result;
    }
    run(input) {
        return this.queue(async (table) => {
            let result;
            try {
                const q = parallelRequest.parse(input);
                if (q.action === 'list') {
                    await this.recover(table);
                    result = {};
                }
                else if (q.action === 'start') {
                    await this.start(q, table);
                    result = { note: '已创建并行方案，请查看各会话状态' };
                }
                else {
                    const row = structuredClone(table.get(q.run));
                    check(row, '这组方案已移除，请刷新');
                    result = await this.action(q, row, table);
                }
            }
            catch (err) {
                result = { ok: false, note: describe(err) };
            }
            const runs = Array.from(table.entries(), ([, record]) => {
                const { receipts: _, ...run } = record;
                return run;
            }).sort((a, b) => b.created - a.created);
            const dirs = this.ctx.workspaceRegistry
                .list()
                .filter((w) => w.path !== this.root && !w.path.startsWith(this.root + sep));
            const workspaces = (await Promise.all(dirs.map(async (w) => {
                const git = await exists(join(w.path, '.git')).catch(() => undefined);
                if (git?.isDirectory() || git?.isFile())
                    return { id: w.id, title: w.title || basename(w.path) || w.path, path: w.path };
            }))).filter((w) => w !== undefined);
            return { ok: true, note: '', runs, workspaces, ...result };
        });
    }
    async recover(table) {
        let catalog;
        for (const [id, original] of table.entries()) {
            const row = structuredClone(original);
            let changed = false;
            for (const c of row.candidates) {
                if (this.handles.has(c.id) || (c.status !== 'running' && c.status !== 'preparing'))
                    continue;
                catalog ??= await this.host.catalog();
                if (c.sid && catalog.sessions.some((s) => s.id === c.sid && (s.running || s.pending)))
                    continue;
                const out = c.sid ? await this.host.receipt?.(c.sid, c.id).catch(() => undefined) : undefined;
                update(c, out);
                changed = true;
            }
            if (changed)
                await table.put(id, row);
        }
    }
    async start(q, table) {
        check(Array.from(table.keys()).length < 40, '已保留 40 组方案，请先清理旧方案');
        const ws = this.ctx.workspaceRegistry;
        const repos = [];
        for (const wid of q.workspaces) {
            const source = ws.list().find((w) => w.id === wid);
            check(source && source.path !== this.root && !source.path.startsWith(this.root + sep), '请选择原始工作区');
            const path = source.path;
            check(!this.root.startsWith(path + sep) && !repos.some((r) => r.path === path), '请勿重复选择仓库或选择并跑目录的父级');
            const base = await head(path);
            await clean(path);
            const label = basename(path)
                .replace(/[^\p{L}\p{N}_.-]/gu, '-')
                .slice(0, 50)
                .replace(/\.+$/, '');
            repos.push({
                workspace: wid,
                path,
                base,
                folder: q.workspaces.length === 1 ? '' : String(repos.length + 1) + '-' + label,
            });
        }
        for (const { provider, model } of q.targets)
            check((await this.host.models(provider)).includes(model), '模型已不可用，请刷新后重新选择');
        await mkdir(this.root, { recursive: true, mode: 0o700 });
        await exact(this.root);
        const row = {
            id: randomUUID(),
            created: Date.now(),
            prompt: q.prompt,
            repos,
            receipts: [],
            candidates: q.targets.map((t) => {
                const id = randomUUID();
                return {
                    ...t,
                    id,
                    path: join(this.root, id),
                    workspace: '',
                    sid: '',
                    status: 'preparing',
                    note: '',
                    tokens: 0,
                };
            }),
        };
        const save = () => table.put(row.id, structuredClone(row));
        await save();
        // Dispatches overlap, but writes to the shared Git admin directories and
        // DSH registry are serialized. Save ownership before every dispatch.
        for (const [i, c] of row.candidates.entries()) {
            this.signal.throwIfAborted();
            const title = '方案 ' + (i + 1) + ' · ' + q.prompt.replace(/\s+/g, ' ').slice(0, 56);
            try {
                if (repos.length > 1)
                    await mkdir(c.path, { mode: 0o700 });
                for (const repo of repos) {
                    this.signal.throwIfAborted();
                    await addTree(c.path, repo);
                }
                this.signal.throwIfAborted();
                c.workspace = (await ws.create(c.path, title)).id;
                await save();
                c.sid = await this.host.create({
                    action: 'spawn',
                    workspace: c.workspace,
                    provider: c.provider,
                    model: c.model,
                    title,
                });
                c.status = 'running';
                await save();
                const preamble = '你正在独立工作树中执行并行方案。仅修改当前工作区内的文件，保留未提交的改动供用户对比。请勿提交、暂存、推送、切换分支或操作其他工作树。';
                const dirs = repos.length === 1 ? '' : '\n仓库目录 ' + repos.map((r) => r.folder).join('、');
                this.signal.throwIfAborted();
                const handle = await this.host.send(c.sid, preamble + dirs + '\n\n' + q.prompt, '并行方案', c.provider, () => !this.signal.aborted, c.id);
                check(handle, '原生会话正忙，未派发本次请求');
                this.handles.set(c.id, handle);
                const finish = (out) => this.queue(async (t) => {
                    const latest = structuredClone(t.get(row.id));
                    const current = latest?.candidates.find((x) => x.id === c.id);
                    if (!latest || !current || current.status !== 'running')
                        return;
                    update(current, out);
                    await t.put(row.id, latest);
                })
                    .finally(() => this.handles.delete(c.id))
                    .catch(() => { });
                void handle.finished.then(finish, () => finish());
            }
            catch (err) {
                c.status = 'failed';
                c.note = describe(err);
                await save();
            }
        }
    }
    source(repo) {
        check(this.ctx.workspaceRegistry.list().some((w) => w.id === repo.workspace && w.path === repo.path), '原工作区已移除或路径变化');
    }
    async idle(c, row, source) {
        check(c.status !== 'running' && c.status !== 'preparing' && !this.handles.has(c.id), '方案仍在执行，请先停止或等待完成');
        check(c.path === join(this.root, c.id), '方案路径无效');
        const { sessions } = await this.host.catalog();
        check(!sessions.some((s) => (s.id === c.sid || s.wid === c.workspace || (source && s.wid === source.workspace)) &&
            (s.running || s.pending)), '相关会话仍在工作，请稍后重试');
        if (source)
            this.source(source);
        else
            for (const r of row.repos)
                this.source(r);
    }
    async removal(row, c) {
        await this.idle(c, row);
        const registry = this.ctx.workspaceRegistry;
        const ws = registry.list().find((w) => w.id === c.workspace || w.path === c.path);
        if (ws)
            check(ws.path === c.path && ws.id === c.workspace && ws.sessionIds.every((id) => id === c.sid), '工作区已有其他会话关联，请先核对');
        const files = [], entries = [];
        if (await exists(c.path)) {
            await exact(c.path);
            if (row.repos.length > 1)
                check((await readdir(c.path)).every((p) => row.repos.some((r) => r.folder === p)), '多仓目录中还有其他文件，请先移走');
            for (const repo of row.repos) {
                if (!(await exists(tree(c.path, repo))))
                    continue;
                const info = await removable(c.path, repo);
                entries.push({ repo, version: info.version });
                files.push(...info.changes.map((d) => [repo.folder, d.file].filter(Boolean).join('/')));
            }
        }
        return { ws, files, entries, version: fingerprint([row.id, c.id, entries.map((e) => e.version)]) };
    }
    async action(q, row, table) {
        if (q.action === 'forget') {
            check(row.candidates.every((c) => c.status === 'removed'), '请先清理所有工作树');
            await table.delete(row.id);
            return { note: '已清除方案记录和撤回检查点' };
        }
        if (q.action === 'summary') {
            const summary = [];
            for (const c of row.candidates) {
                if (c.status === 'running' || c.status === 'preparing' || c.status === 'removed')
                    continue;
                for (const repo of row.repos) {
                    const pair = { workspace: repo.workspace, candidate: c.id };
                    try {
                        this.source(repo);
                        check(c.path === join(this.root, c.id), '方案路径无效');
                        const { changes } = await reviewTree(c.path, repo);
                        summary.push({
                            ...pair,
                            count: changes.length,
                            blocked: changes.filter((f) => f.blocked).length,
                            note: '',
                        });
                    }
                    catch (err) {
                        summary.push({ ...pair, count: 0, blocked: 0, note: describe(err) });
                    }
                }
            }
            return { summary };
        }
        if (q.action === 'undo') {
            const repo = row.repos.find((r) => r.workspace === q.workspace);
            const receipt = row.receipts.find((r) => r.id === q.checkpoint);
            check(repo?.checkpoint && receipt && repo.checkpoint.id === q.checkpoint, '检查点已变化，请刷新');
            this.source(repo);
            check(!(await this.host.catalog()).sessions.some((s) => s.wid === q.workspace && (s.running || s.pending)), '原仓库仍有正在运行的会话');
            const selection = q.files ?? repo.checkpoint.files;
            const files = receipt.files.filter((f) => selection.includes(f.file));
            check(files.length > 0 && selection.length === files.length, '请从当前检查点选择需要撤回的文件');
            const verify = async () => {
                await checkFiles(repo.path, repo.base, files, 'after');
                this.signal.throwIfAborted();
            };
            await verify();
            await applyChanges(repo.path, files.map((f) => f.patch).join(''), true, verify);
            receipt.files = receipt.files.filter((f) => !selection.includes(f.file));
            if (receipt.files.length)
                repo.checkpoint.files = receipt.files.map((f) => f.file);
            else {
                delete repo.checkpoint;
                row.receipts = row.receipts.filter((r) => r.id !== receipt.id);
            }
            await table.put(row.id, row);
            return { note: '已撤回 ' + files.length + ' 个文件，保留其他改动' };
        }
        const c = row.candidates.find((c) => c.id === q.candidate);
        check(c && c.status !== 'removed', '方案已清理，请刷新');
        if (q.action === 'stop') {
            check(this.handles.get(c.id)?.stop(), '无法停止，请在原生会话中核对当前回合');
            return { note: '已请求停止' };
        }
        const address = { run: row.id, candidate: c.id };
        if (q.action === 'prepareRemoval' || q.action === 'remove') {
            const { ws, files, entries, version } = await this.removal(row, c);
            if (q.action === 'prepareRemoval')
                return { removal: { ...address, files, version } };
            check(q.version === version, '工作树已变化，请刷新并重新确认');
            const registry = this.ctx.workspaceRegistry;
            const sid = ws?.sessionIds.find((id) => id === c.sid);
            if (sid && !registry.archivedSessionIds.includes(sid))
                await registry.archiveSession(sid);
            for (const entry of entries)
                await removeTree(c.path, entry.repo, entry.version);
            if (row.repos.length > 1 && (await exists(c.path)))
                await rmdir(c.path);
            if (ws)
                await registry.delete(ws.id);
            c.status = 'removed';
            c.note = '';
            await table.put(row.id, row);
            return { note: '已清理工作树，原生会话记录保留' };
        }
        const repo = row.repos.find((r) => r.workspace === q.workspace);
        check(repo, '仓库已移除');
        await this.idle(c, row, repo);
        const { changes, version } = await reviewTree(c.path, repo);
        if (q.action === 'review')
            return {
                review: {
                    ...address,
                    workspace: q.workspace,
                    version,
                    changes: changes.map(({ file, patch, blocked }) => ({ file, patch, blocked })),
                },
            };
        check(version === q.version, '方案已发生变化，请重新对比');
        const selected = changes.filter((d) => q.files.includes(d.file));
        check(selected.length === q.files.length && selected.every((d) => !d.blocked && d.patch), '选中项不可采纳');
        const patch = selected.map((d) => d.patch).join('');
        const files = selected.map(({ file, before, after, patch }) => ({ file, before, after, patch }));
        const retained = row.receipts.find((r) => r.id === repo.checkpoint?.id)?.files ?? [];
        check(!retained.some((f) => q.files.includes(f.file)), '选中了已采纳的文件，请先从检查点撤回同名文件');
        const combined = [...retained, ...files];
        check(combined.length <= 80 && combined.reduce((n, f) => n + Buffer.byteLength(f.patch), 0) <= 512 * 1024, '当前检查点容量不足，请先处理已采纳的改动');
        const verify = async () => {
            this.source(repo);
            await clean(repo.path, retained.map((f) => f.file));
            if (retained.length)
                await checkFiles(repo.path, repo.base, retained, 'after');
            await checkFiles(repo.path, repo.base, files, 'before');
            this.signal.throwIfAborted();
        };
        await verify();
        const previous = structuredClone(row);
        const id = randomUUID();
        row.receipts = row.receipts.filter((r) => r.id !== repo.checkpoint?.id);
        row.receipts.push({ id, files: combined });
        repo.checkpoint = { id, candidate: c.id, files: combined.map((f) => f.file) };
        // Persist the inverse before touching the source. A stale checkpoint can
        // never undo unrelated edits because both HEAD and postimage are checked.
        await table.put(row.id, row);
        try {
            await applyChanges(repo.path, patch, false, verify);
        }
        catch (err) {
            await table.put(row.id, previous);
            throw err;
        }
        return { note: '已采纳 ' + files.length + ' 个文件，可从本组检查点撤回' };
    }
}
//# sourceMappingURL=parallel.js.map