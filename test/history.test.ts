import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { createRequire } from 'node:module'
import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId, buildSessionHeader, checkSessionLog } from '@deepseek-ai/dsh-session'
import { Session } from '@deepseek-ai/dsh-session-store'
import { historyRows, pendingHistory, SessionHistory } from '../src/host/history.ts'
import { scanHistory, visibleText } from '../src/host/history-files.ts'
import { historyPage, historyRequest, historyResult, type HistoryRequest } from '../src/shared/history.ts'
import type { NativeHost } from '../src/host/runtime.ts'

async function project(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'sat-history-')))
  t.after(() => rm(home, { force: true, recursive: true }))
  const cwd = join(home, 'workspace')
  await mkdir(cwd)
  const roots = new Map([[cwd, 'w']])
  const write = async (name: string, ...rows: unknown[]) => {
    const path = join(home, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, rows.map((r) => JSON.stringify(r) + '\n').join(''))
    return path
  }
  const claude = {
    type: 'user',
    cwd,
    sessionId: 'claude-a',
    message: { role: 'user', content: '如何优化？' },
  }
  return { home, cwd, roots, write, claude }
}

test('native history only carries visible user and assistant text; reads four formats and confines paths', async (t) => {
  const { home, cwd, roots, write, claude } = await project(t)
  await write(
    '.claude/projects/work/a.jsonl',
    claude,
    { ...claude, isMeta: true, message: { role: 'user', content: 'private meta' } },
    {
      ...claude,
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', text: 'private thought' },
          { type: 'tool_use', text: 'private args' },
          { type: 'text', text: '修复完成' },
        ],
      },
    },
    {
      ...claude,
      message: { role: 'user', content: [{ type: 'tool_result', content: 'private tool result' }] },
    },
  )
  const external = await write('outside.jsonl', { ...claude, sessionId: 'other' })
  await symlink(external, join(home, '.claude/projects/work/link.jsonl'))
  await write('.claude/projects/work/wrong.jsonl', { ...claude, sessionId: 'bad', cwd: join(cwd, '..') })
  await write('.claude/projects/work/child.jsonl', { ...claude, sessionId: 'child', isSidechain: true })
  await write(
    '.pi/agent/sessions/data/x.jsonl',
    { type: 'session', id: 'pi-a', cwd },
    { type: 'message', message: { role: 'system', content: 'private system' } },
    {
      type: 'message',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: '继续 Pi' },
          { type: 'image', text: 'private image' },
        ],
      },
    },
  )
  await write(
    '.codex/sessions/2026/12/01/rollout-x.jsonl',
    { type: 'session_meta', payload: { id: 'codex-a', cwd } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'private duplicate' } },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: '# AGENTS.md instructions\nprivate rules' },
          { type: 'input_text', text: '继续 Codex' },
          { type: 'input_image', text: 'private data' },
        ],
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'commentary',
        content: [{ type: 'output_text', text: 'private commentary' }],
      },
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase: 'final_answer',
        content: [{ type: 'output_text', text: 'OK' }],
      },
    },
  )
  const dbpath = join(home, '.local/share/opencode/opencode.db')
  await mkdir(dirname(dbpath), { recursive: true })
  const db = new DatabaseSync(dbpath)
  db.exec(
    'CREATE TABLE session(id, directory, time_updated,parent_id,time_archived); CREATE TABLE message(id,session_id,time_created,data); CREATE TABLE part(id,message_id,session_id,time_created,data)',
  )
  db.prepare('INSERT INTO session VALUES (?,?,?,null,null)').run('open-a', cwd, Date.now())
  db.prepare('INSERT INTO message VALUES (1,?,1,?)').run('open-a', JSON.stringify({ role: 'user' }))
  for (const [i, part] of [
    { type: 'text', text: '继续 OpenCode' },
    { type: 'tool', text: 'private inputs' },
    { type: 'text', synthetic: true, text: 'private prompt' },
  ].entries()) {
    db.prepare('INSERT INTO part VALUES (?,1,?,1,?)').run(i, 'open-a', JSON.stringify(part))
  }
  db.close()
  const { files, warning } = await scanHistory(home, roots)
  assert.equal(warning, '')
  const results = Object.fromEntries(
    [...files.values()].map((f) => [f.snapshot.agent, f.snapshot.messages.map((m) => m.text)]),
  )
  assert.deepEqual(results, {
    claude: ['如何优化？', '修复完成'],
    pi: ['继续 Pi'],
    codex: ['继续 Codex', 'OK'],
    opencode: ['继续 OpenCode'],
  })
  assert.doesNotMatch(JSON.stringify([...files.values()].map((f) => f.snapshot)), /private/)
  assert.equal((await scanHistory(home, new Map())).files.size, 0)
})

test('credentials and hidden content are removed before preview and indexing', () => {
  const safe = visibleText(
    'test API_KEY: sk-' +
      'x'.repeat(32) +
      '\nPassword: hunter42\nAuthorization: Bearer demoexample123\nhttps://jd:nottell@host/\n<thinking>hidden</thinking>\n-----BEGIN OPENSSH PRIVATE KEY-----\nprivatematerial',
  )
  assert.doesNotMatch(safe, /xxxx|hunter42|demoexample|nottell|hidden|privatematerial/)
  assert.equal(visibleText('<system-reminder>private</system-reminder>'), '')
  assert.equal(visibleText('ordinary response'), 'ordinary response')
  assert.equal(historyRequest.safeParse({ action: 'list', path: '/any' }).success, false)
  assert.equal(
    historyRequest.safeParse({ action: 'preview', workspace: 'w', id: '../../etc/passwd' }).success,
    false,
  )
})

test('sort, paging and filters honor workspace, agent, date and message matches', async (t) => {
  const { home, roots, write, claude } = await project(t)
  await write('.claude/projects/w/a.jsonl', claude)
  const one = [...(await scanHistory(home, roots)).files.values()][0]!
  const entries = Array.from({ length: historyPage + 2 }, (_, i) => ({
    ...one,
    updated: i,
    snapshot: {
      ...one.snapshot,
      id: String(i),
      messages: [{ role: 'assistant' as const, text: 'Match body' }],
    },
  }))
  const page = (q: Partial<Extract<HistoryRequest, { action: 'list' }>>) =>
    historyRows(entries, { action: 'list', ...q }, new Map([['1', 'known']]), new Set(['known']))
  assert.equal(page({}).rows.length, historyPage)
  assert.equal(page({ agent: 'codex' }).total, 0)
  assert.equal(page({ workspace: 'other' }).total, 0)
  assert.equal(page({ since: 1, before: 5, query: 'mAtCh' }).total, 4)
  const last = page({ offset: historyPage })
  assert.deepEqual(
    last.rows.map((x) => x.updated),
    [1, 0],
  )
  assert.equal(last.rows[0]?.archived, true)
})

function fakeHost(cwd: string, home: string, bound = false) {
  // Use the session-store's own in-memory data implementation, avoiding any
  // writes to the local DSH database or starts of the user's installed CLIs.
  const { ArraySessionData } = createRequire(import.meta.resolve('@deepseek-ai/dsh-session-store'))(
    '@deepseek-ai/dsh-session-data',
  )
  const sessions: Session[] = []
  const selected: unknown[] = []
  const workspace = {
    id: 'w',
    defaultEnvironmentId: 'env',
    title: 'Workspace',
    sessionIds: bound ? ['live'] : ([] as string[]),
  }
  const archived: string[] = []
  type Step = (event: unknown, next: () => Promise<unknown>) => Promise<{ messages: unknown[] }>
  let before!: Step
  let verifier!: Context['agentBridgeHistory']
  const agents = new Map<string, { session: Session }>()
  const ctx = {
    agents,
    provide: (_key: string, value: Context['agentBridgeHistory']) => {
      verifier = value
    },
    on: (event: string, listener: Step) => {
      if (event === 'agent/pre-step') before = listener
    },
    get: (key: string) =>
      key === 'satLocalAgents'
        ? { commandScope: (kernel: string) => ({ kernel }) }
        : key === 'dshHomePath'
          ? (subdir: string) => join(home, subdir)
          : key === 'dshAcp' && bound
            ? {
                recoverySnapshot: async () => ({
                  dshSessionId: 'live',
                  acpSessionId: 'claude-a',
                  provider: 'acp-claude',
                }),
              }
            : undefined,
    llm: { resolveCallConfig: async () => {} },
    workspaceRegistry: {
      list: () => [workspace],
      archivedSessionIds: archived,
      environments: {
        mainDirectory: (id: string) => {
          assert.equal(id, 'env')
          return cwd
        },
      },
    },
    sessionController: {
      create: async ({ sessionId: id }: { sessionId: SessionId }) => {
        workspace.sessionIds.push(id)
        const log = checkSessionLog(id, buildSessionHeader(id), [], undefined, 'snapshot')
        sessions.push(
          Session.fromData(new ArraySessionData(log, { getState: () => undefined }), { mode: 'create' }),
        )
        agents.set(id, { session: sessions.at(-1)! })
        return { sessionId: id }
      },
    },
  } as unknown as Context
  const host = {
    models: async () => ['m'],
    agent: async () => ({ session: sessions.at(-1), model: { select: (s: unknown) => selected.push(s) } }),
    rename: async () => {},
  } as unknown as NativeHost
  const service = new SessionHistory(ctx, host, home)
  const run = async (q: HistoryRequest) => historyResult.parse(await service.run(q))
  const prepare = async () => {
    const list = await run({ action: 'list' })
    assert(list.kind === 'list')
    const id = list.rows[0]!.id
    const view = await run({ action: 'preview', id, workspace: 'w' })
    assert(view.kind === 'preview')
    return { action: 'import', id, workspace: 'w', revision: view.revision, model: 'm' } as const
  }
  const send = async (text: string, kind = 'owner', rpcId = 'test') => {
    const session = sessions[0]!
    const input = { source: { kind: 'user', rpcId, principal: { kind } }, content: [{ type: 'text', text }] }
    const event = {
      agent: { id: session.id, session },
      step: 1,
      modelSelection: { provider: 'acp-claude' },
      signal: new AbortController().signal,
    }
    const decision = await before(event, async () => ({ kind: 'enter', messages: [input] }))
    assert.deepEqual(decision.messages.at(-1), input)
    return decision.messages
  }
  return { sessions, archived, selected, run, prepare, send, verifier }
}

test('native continuation is idempotent, rechecks the writer and never injects a history excerpt', async (t) => {
  const { home, cwd, write, claude } = await project(t)
  const sessionId = '00112233-4455-4677-8899-aabbccddeeff'
  const folder = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  await write('.claude/projects/' + folder + '/' + sessionId + '.jsonl', { ...claude, sessionId })
  const { run, prepare, sessions, archived, send, verifier } = fakeHost(cwd, home)
  const request = { ...(await prepare()), action: 'resume' } as const
  const occupy = () => write('.claude/sessions/' + process.pid + '.json', { sessionId, pid: process.pid })
  const path = await occupy()
  assert.equal((await run(request)).kind, 'error')
  assert.equal(sessions.length, 0)
  await rm(path)
  const [first, ...others] = await Promise.all(Array.from({ length: 8 }, () => run(request)))
  assert(first?.kind === 'opened')
  for (const result of others) assert.deepEqual(first, result)
  assert.deepEqual(await run(request), first)
  assert.equal(sessions.length, 1)
  assert.equal(sessions[0]!.snapshotEvents().length, 1)
  assert.equal((await send('next')).length, 1)
  assert.equal(await verifier.verify(first.sid, 'acp-codex', cwd), undefined)
  assert.equal(await verifier.verify(first.sid, 'acp-claude', home), undefined)
  assert.equal(await verifier.verify(first.sid, 'acp-claude', cwd), sessionId)
  await occupy()
  assert.equal(await verifier.verify(first.sid, 'acp-claude', cwd), undefined)
  await rm(path)
  archived.push(first.sid)
  assert.equal(await verifier.verify(first.sid, 'acp-claude', cwd), undefined)
})

test('double import uses one real DSH session record; it is not a fabricated turn and enters context once', async (t) => {
  const { home, cwd, write, claude } = await project(t)
  await write('.claude/projects/w/a.jsonl', claude)
  const { run, prepare, sessions, selected, archived, send } = fakeHost(cwd, home)
  const request = await prepare()
  assert.equal((await run({ ...request, model: 'other' })).kind, 'error')
  assert.equal((await run({ ...request, workspace: 'different' })).kind, 'error')
  const answers = await Promise.all([run(request), run(request)])
  assert.equal(answers[0]?.kind, 'opened')
  assert.deepEqual(answers[0], answers[1])
  assert.deepEqual(await run(request), answers[0])
  assert.equal(sessions.length, 1)
  assert.deepEqual(selected, [{ provider: 'acp-claude', model: 'm' }])
  const session = sessions[0]!
  assert.equal(session.deriveMessages().length, 0)
  assert.equal(pendingHistory(session, 'acp-pi'), undefined)
  assert.equal((await send('/help')).length, 1)
  assert.equal((await send('native command', 'owner', 'sat-command-1')).length, 1)
  assert.equal((await send('read', 'guest')).length, 1)
  const first = await send('继续')
  assert.equal(first.length, 2)
  assert.match(JSON.stringify(first[0]), /如何优化/)
  const notice = pendingHistory(session, 'acp-claude')
  assert(notice)
  assert.match(JSON.stringify(notice.content), /如何优化/)
  session.append('user/message', notice, { surfaceOp: 'append' })
  assert.equal(pendingHistory(session, 'acp-claude'), undefined)
  assert.equal((await send('继续')).length, 1)
  archived.push(session.id)
  assert.equal((await run(request)).kind, 'error')
})

test('an existing ACP binding wins and a changed external preview never imports silently', async (t) => {
  const { home, cwd, write, claude } = await project(t)
  const path = await write('.claude/projects/w/a.jsonl', claude)
  const linked = fakeHost(cwd, home, true)
  assert.deepEqual(await linked.run(await linked.prepare()), { kind: 'opened', sid: 'live' })
  assert.equal(linked.sessions.length, 0)
  const fresh = fakeHost(cwd, home)
  const request = await fresh.prepare()
  await appendFile(
    path,
    JSON.stringify({ ...claude, message: { role: 'user', content: 'new message' } }) + '\n',
  )
  assert.equal((await fresh.run(request)).kind, 'error')
  assert.equal(fresh.sessions.length, 0)
})

test('bounded preview keeps both sides of the latest long exchange without accepting attachments', async (t) => {
  const { home, roots, write, claude } = await project(t)
  await write('.claude/projects/w/long.jsonl', claude, {
    ...claude,
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [
        { type: 'text', text: 'x'.repeat(14000) },
        { type: 'tool_use', text: 'hidden' },
      ],
    },
  })
  const { files } = await scanHistory(home, roots)
  const snapshot = [...files.values()][0]!.snapshot
  assert.equal(snapshot.truncated, true)
  assert.deepEqual(
    snapshot.messages.map((m) => m.role),
    ['user', 'assistant'],
  )
  assert.ok(JSON.stringify(snapshot.messages).length < 12000)
  assert.doesNotMatch(JSON.stringify(snapshot.messages), /hidden/)
})

test('Pi history follows the active branch instead of disclosing abandoned siblings', async (t) => {
  const { home, roots, write, cwd } = await project(t)
  await write(
    '.pi/agent/sessions/data/fork.jsonl',
    { type: 'session', id: 'pi-fork', cwd },
    { type: 'message', id: 'q', parentId: null, message: { role: 'user', content: '问题' } },
    { type: 'message', id: 'old', parentId: 'q', message: { role: 'assistant', content: 'private branch' } },
    { type: 'message', id: 'new', parentId: 'q', message: { role: 'assistant', content: '当前回答' } },
  )
  const { files } = await scanHistory(home, roots)
  assert.deepEqual(
    [...files.values()][0]?.snapshot.messages.map((m) => m.text),
    ['问题', '当前回答'],
  )
})
