import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, symlink, appendFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { activeClaude, NativeFeed, transcriptPath, type NativeSource } from '../src/host/native-feed.ts'
import { nativeTurns } from '../src/host/native-turns.ts'
import { threadsRequest, threadsResult } from '../src/shared/threads.ts'

async function fixture(t: TestContext, kernel: NativeSource['kernel']) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'bridge-native-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const cwd = join(home, 'work')
  await mkdir(cwd)
  const id = '019442a7-7000-7597-97fc-3ec35ee26747'
  const source = { kernel, cwd, id }
  const path =
    kernel === 'claude'
      ? join(home, '.claude/projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl')
      : join(home, '.codex/sessions/2025/01/07', 'rollout-2025-01-07T12-00-00-' + id + '.jsonl')
  await mkdir(dirname(path), { recursive: true })
  const append = (...entries: unknown[]) =>
    appendFile(path, entries.map((r) => JSON.stringify(r) + '\n').join(''))
  return { path, source, append, home, feed: new NativeFeed(home) }
}

test('Claude transcript sync reads complete appends once, hides host context, and rejects moved roots', async (t) => {
  const { path, source, append, feed } = await fixture(t, 'claude')
  const user = {
    type: 'user',
    sessionId: source.id,
    cwd: source.cwd,
    message: {
      role: 'user',
      content: [
        'Current DSH tools connection: MCP server dshteam_1234',
        'Replace prior DSH runtime-context and skill-catalog',
        'Current host instructions (replace earlier settings)',
        'native input',
      ].map((text) => ({ type: 'text', text })),
    },
  }
  const response = {
    ...user,
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [
        { type: 'thinking', text: 'private' },
        { type: 'tool_use', text: 'private' },
        { type: 'text', text: 'reply' },
      ],
    },
  }
  await append(user, { ...user, isMeta: true }, response)
  const first = await feed.read(source)
  assert.deepEqual(
    first?.lines.map((line) => line.text),
    ['native input', 'reply'],
  )
  const external = JSON.stringify({ ...user, message: { role: 'user', content: 'outside' } })
  await appendFile(path, external.slice(0, 42))
  assert.deepEqual(await feed.read(source), first)
  await appendFile(path, external.slice(42) + '\n')
  const later = await feed.read(source)
  assert.deepEqual(
    later?.lines.map((line) => line.text),
    ['native input', 'reply', 'outside'],
  )
  assert.deepEqual(await feed.read(source), later)
  await append({ ...user, cwd: dirname(source.cwd) })
  await assert.rejects(feed.read(source), /Foreign/)
  await rm(path)
  await symlink(join(source.cwd, 'external.jsonl'), path)
  assert.equal(await feed.read(source), undefined)
})

test('Codex UUID date search, rollback, child filtering and cursor isolation', async (t) => {
  const { path, source, append, feed, home } = await fixture(t, 'codex')
  const session = { type: 'session_meta', payload: { cwd: source.cwd, id: source.id } }
  const message = (text: string) => ({
    type: 'response_item',
    payload: { role: 'user', type: 'message', content: [{ type: 'input_text', text }] },
  })
  await append(session, message('first'), message('abandoned'))
  assert.equal(await transcriptPath(source, home), path)
  assert.equal(await transcriptPath({ ...source, id: '../unknown' }, home), undefined)
  assert.equal((await feed.read(source))?.lines.length, 2)
  await append(
    { type: 'event_msg', payload: { type: 'thread_rolled_back', num_turns: 1 } },
    message('revised'),
  )
  assert.deepEqual(
    (await feed.read(source))?.lines.map((line) => line.text),
    ['first', 'revised'],
  )
  await append({ ...session, payload: { ...session.payload, parent_thread_id: 'parent' } })
  await assert.rejects(feed.read(source), /Foreign/)
})

test('Claude active registry prevents adoption while another writer owns the session', async (t) => {
  const { home, source } = await fixture(t, 'claude')
  const root = join(home, '.claude/sessions')
  assert.equal(await activeClaude(source.id, home), false)
  await mkdir(root)
  await writeFile(
    join(root, process.pid + '.json'),
    JSON.stringify({ pid: process.pid, sessionId: source.id }),
  )
  assert.equal(await activeClaude(source.id, home), true)
  assert.equal(await activeClaude('different', home), false)
})

test('native rewind only targets completed, same-binding turns with a real historical cursor', () => {
  const events: SessionEvent[] = []
  function turn(options: { cursor?: string; sid?: string; epoch?: number; error?: boolean } = {}) {
    const proof = {
      kind: 'dsh-acp',
      version: 1,
      ownerDshSessionId: options.sid ?? 'owner',
      agentSessionId: 'native',
      committedPromptOrdinal: events.length + 1,
      bindingEpoch: options.epoch ?? 2,
      profileGeneration: 1,
      launchFingerprint: 'mac',
      historyForkPoint: options.cursor ? { kind: 'cursor', cursorId: options.cursor } : undefined,
    }
    const add = (type: string, data: unknown = {}) =>
      events.push({ type, data, time: 42, seq: events.length } as SessionEvent)
    add('turn/start')
    add('assistant/message', {
      message: { source: { replayState: { response: proof } }, content: [{ type: 'text', text: 'answer' }] },
    })
    add('turn/end', { reason: { kind: options.error ? 'error' : 'completed' } })
  }
  turn({ cursor: 'other', sid: 'parent' })
  turn({ cursor: 'stale', epoch: 1 })
  turn({ cursor: 'failure', error: true })
  turn()
  turn({ cursor: 'valid' })
  turn()
  const turns = nativeTurns(events, 'owner', 'native')
  assert.deepEqual(
    turns.map((t) => [t.seq, t.latest]),
    [
      [14, false],
      [17, true],
    ],
  )
  assert.deepEqual(nativeTurns(events, 'owner', 'foreign'), [])
  assert.equal(threadsResult.safeParse({ ok: true, turns }).success, true)
  assert.equal(
    threadsRequest.safeParse({ action: 'fork', sid: 'owner', through: 14, cursor: 'fake' }).success,
    false,
  )
})
