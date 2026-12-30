import { test, type TestContext } from 'node:test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, realpath, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { Parallel } from '../src/host/parallel.ts'
import type { Host, Output } from '../src/host/runtime.ts'
import { parallelResult, type ParallelRequest } from '../src/shared/parallel.ts'

const completed: Output = { status: 'completed', tokens: 180, text: '已处理', proof: '' }
const targets = [
  { provider: 'acp-claude', model: 'alpha' },
  { provider: 'dsh', model: 'beta' },
]
async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sat-session-')))
  const dirs = new Map<string, { path: string; sessionIds: string[]; id: string }>()
  for (const id of ['api', 'web']) {
    const path = join(root, id)
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: root,
        env: {
          ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))),
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
        },
      })
    git('init', '--quiet', path)
    await writeFile(join(path, 'app'), 'original\n')
    git('-C', path, 'add', 'app')
    git(
      '-C',
      path,
      '-c',
      'user.email=a@example.com',
      '-c',
      'user.name=test',
      'commit',
      '--quiet',
      '-m',
      'base',
    )
    dirs.set(id, { path, id, sessionIds: [] })
  }
  const rows = new Map<string, unknown>()
  const archived: string[] = []
  const db = {
    table: () => ({
      get: (id: string) => rows.get(id),
      put: (id: string, value: unknown) => rows.set(id, structuredClone(value)),
      delete: (id: string) => rows.delete(id),
      entries: () => rows.entries(),
      keys: () => rows.keys(),
    }),
    close: () => {},
  }
  const ctx = {
    storageDomain: { open: async () => db },
    workspaceRegistry: {
      list: () =>
        Array.from(dirs.values(), ({ id, sessionIds }) => ({
          id,
          sessionIds,
          defaultEnvironmentId: 'env-' + id,
        })),
      environments: { mainDirectory: (id: string) => dirs.get(id.slice(4))!.path },
      create: async (path: string) => {
        const id = 'ws' + dirs.size
        dirs.set(id, { id, path, sessionIds: [] })
        return dirs.get(id)
      },
      archiveSession: async (sid: string) => archived.push(sid),
      archivedSessionIds: archived,
      delete: async (id: string) => dirs.delete(id),
    },
  } as unknown as Context
  const calls: { sid: string; provider: string; body: string; run: string }[] = []
  const resolvers = new Map<string, (o: Output) => void>()
  const sessions: { id: string; wid: string; running: boolean; pending: number }[] = []
  const host: Partial<Host> = {
    models: async () => ['alpha', 'beta'],
    create: async (q) => {
      const sid = 'sid' + calls.length
      dirs.get(q.workspace!)!.sessionIds.push(sid)
      sessions.push({ id: sid, wid: q.workspace!, running: false, pending: 0 })
      return sid
    },
    catalog: async () => ({ sessions }) as Awaited<ReturnType<Host['catalog']>>,
    send: async (sid, body, _from, provider, valid, run) => {
      assert.ok(valid())
      calls.push({ sid, provider, body, run: run! })
      return {
        finished: new Promise<Output>((ok) => resolvers.set(sid, ok)),
        stop: () => {
          resolvers.get(sid)!({ ...completed, status: 'cancelled' })
          return true
        },
      }
    },
    receipt: async (id, run) => (calls.some((c) => c.sid === id && c.run === run) ? completed : undefined),
  }
  let stop = new AbortController()
  const setup = () => new Parallel(ctx, host as Host, stop.signal, join(root, 'trees'))
  let service = setup()
  t.after(async () => {
    stop.abort()
    await rm(root, { recursive: true, force: true })
  })
  return {
    dirs,
    archived,
    sessions,
    root,
    resolvers,
    calls,
    rows,
    restart() {
      stop.abort()
      stop = new AbortController()
      service = setup()
    },
    async go(q: ParallelRequest) {
      return parallelResult.parse(await service.run(q))
    },
  }
}
test('two native sessions share the prompt, never the files, across two repositories', async (t) => {
  const { go, calls, dirs, archived, root, resolvers, restart, rows, sessions } = await fixture(t)
  const launch = await go({ action: 'start', prompt: '实现接口', workspaces: ['api', 'web'], targets })
  assert.ok(launch.ok, launch.note)
  assert.equal(calls.length, 2, JSON.stringify(launch.runs))
  assert.deepEqual(
    calls.map((c) => c.provider),
    targets.map((c) => c.provider),
  )
  assert.equal(calls[0]?.body, calls[1]?.body)
  const group = launch.runs[0]!
  const [a, b] = group.candidates
  assert.ok(a && b)
  assert.notEqual(a.sid, b.sid)
  assert.notEqual(a.path, b.path)
  for (const repo of group.repos) {
    await writeFile(join(a.path, repo.folder, 'app'), 'option A\n')
    assert.equal(await readFile(join(b.path, repo.folder, 'app'), 'utf8'), 'original\n')
    assert.equal(await readFile(join(repo.path, 'app'), 'utf8'), 'original\n')
  }
  const scope = { run: group.id, candidate: a.id, workspace: 'api' }
  assert.equal((await go({ action: 'review', ...scope })).ok, false)
  await go({ action: 'stop', run: group.id, candidate: b.id })
  await new Promise((r) => setImmediate(r))
  assert.equal((await go({ action: 'list' })).runs[0]!.candidates[1]?.status, 'cancelled')
  sessions[0]!.running = true
  restart()
  assert.equal((await go({ action: 'list' })).runs[0]!.candidates[0]?.status, 'running')
  sessions[0]!.running = false
  resolvers.get(a.sid)!(completed)
  const list = await go({ action: 'list' })
  assert.equal(list.runs[0]!.candidates[0]?.status, 'completed')
  assert.equal(calls.length, 2)
  const extra = join(a.path, group.repos[0]!.folder, 'new-file')
  await writeFile(extra, 'created')
  const summary = await go({ action: 'summary', run: group.id })
  assert.deepEqual(
    summary.summary?.map((c) => c.count),
    [2, 1, 0, 0],
  )
  const review = await go({ ...scope, action: 'review' })
  assert.ok(review.review, review.note)
  const adopt = { ...scope, action: 'adopt', version: review.review.version, files: ['app'] } as const
  const file = join(a.path, group.repos[0]!.folder, 'app')
  await writeFile(file, 'changed')
  assert.match((await go({ ...adopt, files: ['app'] })).note, /已发生变化/)
  await writeFile(file, 'option A\n')
  assert.equal((await go({ ...adopt, files: ['../app'] })).ok, false)
  const first = await go({ ...adopt, files: ['app'] })
  assert.ok(first.ok, first.note)
  const alternate = { run: group.id, candidate: b.id, workspace: 'api' }
  await writeFile(join(b.path, group.repos[0]!.folder, 'second'), 'created by B')
  const fromB = await go({ ...alternate, action: 'review' })
  assert.ok(fromB.review, fromB.note)
  const result = await go({ ...alternate, action: 'adopt', version: fromB.review.version, files: ['second'] })
  assert.ok(result.ok, result.note)
  assert.ok(!JSON.stringify(result).includes('diff --git'))
  assert.equal(await readFile(join(root, 'api/app'), 'utf8'), 'option A\n')
  assert.equal(await readFile(join(root, 'api/second'), 'utf8'), 'created by B')
  assert.equal(await readFile(join(root, 'web/app'), 'utf8'), 'original\n')
  const undo = {
    action: 'undo',
    run: group.id,
    workspace: 'api',
    checkpoint: result.runs[0]!.repos[0]!.checkpoint!.id,
  } as const
  restart()
  await writeFile(join(root, 'api/app'), 'my changes\n')
  assert.match((await go(undo)).note, /已变动/)
  const partial = await go({ ...undo, files: ['second'] })
  assert.ok(partial.ok, partial.note)
  assert.deepEqual(partial.runs[0]!.repos[0]!.checkpoint!.files, ['app'])
  await assert.rejects(stat(join(root, 'api/second')), /ENOENT/)
  assert.equal(await readFile(join(root, 'api/app'), 'utf8'), 'my changes\n')
  await writeFile(join(root, 'api/app'), 'option A\n')
  await writeFile(join(root, 'api/other'), 'preserve')
  assert.ok((await go(undo)).ok)
  assert.equal(await readFile(join(root, 'api/other'), 'utf8'), 'preserve')
  assert.equal(await readFile(join(root, 'api/app'), 'utf8'), 'original\n')
  assert.equal((await go({ action: 'forget', run: group.id })).ok, false)
  for (const c of [a, b]) {
    const key = { run: group.id, candidate: c.id }
    const info = await go({ action: 'prepareRemoval', ...key })
    assert.ok(info.removal, info.note)
    assert.equal(info.removal.files.length, c === a ? 3 : 1)
    const cleaned = await go({ action: 'remove', ...key, version: info.removal.version })
    assert.ok(cleaned.ok, cleaned.note)
    assert.ok(archived.includes(c.sid))
    await assert.rejects(stat(c.path), /ENOENT/)
  }
  assert.equal(dirs.size, 2)
  assert.equal((await go({ action: 'forget', run: group.id })).ok, true)
  assert.equal(rows.size, 0)
})
test('a dirty source, duplicated selection or unknown model fails before creating a session', async (t) => {
  const { go, root, dirs, calls } = await fixture(t)
  const launch = { action: 'start' as const, prompt: '修复', workspaces: ['api'], targets }
  assert.equal((await go({ ...launch, workspaces: ['api', 'api'] })).ok, false)
  assert.equal(
    (await go({ ...launch, targets: [targets[0]!, { provider: 'dsh', model: 'fake' }] })).ok,
    false,
  )
  await writeFile(join(root, 'api/app'), 'local')
  assert.equal((await go(launch)).ok, false)
  assert.equal(dirs.size, 2)
  assert.equal(calls.length, 0)
})
