import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { codexLive } from '../src/host/live-codex.ts'

// Exercise the real WebSocket transport with a disposable same-user Unix socket.
// Use the WebSocket server already supplied by the DSH API gateway.
const { WebSocketServer } = createRequire(import.meta.resolve('@deepseek-ai/dsh-api-gateway'))('ws')
const unix = { skip: !process.getuid }
type Packet = { method: string; params: Record<string, unknown>; id: number }
type Socket = {
  on: (event: 'message', handler: (frame: Buffer) => void) => void
  send: (s: string) => void
  terminate: () => void
}
const idle = { type: 'idle' }
const direct = {
  source: 'vscode',
  originator: 'codex-tui',
  createdAt: 10,
  cwd: '/test',
  status: idle,
  ephemeral: false,
  canAcceptDirectInput: true,
}
const id = randomUUID()
const control = () => AbortSignal.timeout(4000)
const q = 'hello'
const original = { id: 'earlier', items: [], status: 'completed' }
const blank = {
  ...direct,
  id,
  sessionId: id,
  path: '/sessions/rollout-2026-12-27T11-30-00-' + id + '.jsonl',
  preview: '',
  updatedAt: direct.createdAt,
}
const noTurns = (threadId: string) =>
  'thread ' +
  threadId +
  ' is not materialized yet; thread/turns/list is unavailable before first user message'
function answered(clientId: string, text = 'MATCHED', prompt = q) {
  return {
    id: clientId,
    status: 'completed',
    items: [
      { type: 'userMessage', clientId, content: [{ type: 'text', text: prompt }] },
      { type: 'agentMessage', text: 'commentary', phase: 'commentary' },
      { type: 'agentMessage', text, phase: 'final_answer' },
      { type: 'agentMessage', text: 'async', delivery: 'async' },
    ],
  }
}

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(await realpath('/tmp'), 'sat-cx-'))
  const previous = process.env.CODEX_HOME
  process.env.CODEX_HOME = home
  const dir = join(home, 'app-server-control')
  await mkdir(dir, { mode: 0o700 })
  const path = join(dir, 'app-server-control.sock')
  const server = createServer()
  const ws = new WebSocketServer({ server })
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
    for (const socket of ws.clients) socket.terminate()
    ws.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(home, { recursive: true, force: true })
  })
  const calls: Packet[] = []
  const peers = new Map<string, object>([[id, { ...direct, id, name: 'live', preview: 'private preview' }]])
  const state = {
    peers,
    loaded: true,
    outcome: 'accepted',
    clientId: '',
    headersError: '',
    delayed: 0,
    existing: [original],
    result: (clientId: string) => [answered('other', 'wrong'), answered(clientId)],
  }
  ws.on('connection', (socket: Socket) => {
    socket.on('message', (frame) => {
      const p = JSON.parse(frame.toString()) as Packet
      calls.push(p)
      const send = (result: unknown) => socket.send(JSON.stringify({ id: p.id, result }))
      const { threadId, itemsView, limit, clientUserMessageId } = p.params
      switch (p.method) {
        case 'initialize':
          return send({})
        case 'initialized':
          return
        case 'thread/loaded/list':
          return send({ data: state.loaded ? [...peers.keys()] : [] })
        case 'thread/read':
          return send({ thread: peers.get(String(threadId)) })
        case 'thread/turns/list': {
          if (state.headersError && (!state.clientId || state.delayed-- > 0)) {
            return socket.send(
              JSON.stringify({ id: p.id, error: { code: -32600, message: state.headersError } }),
            )
          }
          const data = [...(state.clientId ? state.result(state.clientId) : []), ...state.existing].slice(
            0,
            Number(limit),
          )
          return send({
            data: itemsView === 'notLoaded' ? data.map((turn) => ({ ...turn, items: [] })) : data,
          })
        }
        case 'thread/queue/add': {
          if (state.outcome === 'unsupported')
            return socket.send(
              JSON.stringify({ id: p.id, error: { code: -32601, message: 'private details' } }),
            )
          if (state.outcome === 'dropped') return socket.terminate()
          state.clientId = String(clientUserMessageId)
          return send({
            queuedSubmission: {
              id: 'submission',
              clientUserMessageId: state.outcome === 'mismatch' ? 'wrong' : clientUserMessageId,
            },
          })
        }
        default:
          assert.fail('Unexpected method ' + p.method)
      }
    })
  })
  server.listen(path)
  await once(server, 'listening')
  await chmod(path, 0o600)
  const api = codexLive()
  const peer = (await api.discover(control()))[0]!
  assert.equal(peer.id, id)
  return {
    api,
    peer,
    state,
    dir,
    path,
    calls,
    attempts: () => calls.filter((c) => c.method === 'thread/queue/add'),
  }
}

test('live Codex only discovers loaded, input-capable main threads via metadata', unix, async (t) => {
  const { api, peer, state, calls } = await fixture(t)
  for (const excluded of [
    { canAcceptDirectInput: false },
    { ephemeral: true },
    { parentThreadId: id },
    { source: 'exec' },
    { status: { type: 'notLoaded' } },
  ]) {
    const other = randomUUID()
    state.peers.set(other, { ...direct, id: other, ...excluded })
  }
  const result = await api.discover(control())
  assert.deepEqual(result, [peer])
  assert.equal(result[0]?.name, 'live')
  assert.ok(!JSON.stringify(result).includes('private preview'))
  assert.ok(calls.every((c) => c.method !== 'thread/turns/list' && c.method !== 'thread/queue/add'))
  assert.ok(calls.filter((c) => c.method === 'thread/read').every((c) => c.params.includeTurns === false))
})

test(
  'live Codex delivers a first message despite synthetic creation times and delayed storage',
  unix,
  async (t) => {
    const { api, state, attempts, calls } = await fixture(t)
    state.peers.set(id, blank)
    const peer = (await api.discover(control()))[0]!
    state.peers.set(id, { ...blank, createdAt: 12, updatedAt: 12 })
    assert.deepEqual(await api.discover(control()), [peer])
    assert.ok(calls.every((c) => c.method !== 'thread/turns/list'))
    assert.ok(!JSON.stringify(peer).includes(blank.path))
    state.headersError = noTurns(id)
    state.delayed = 1
    state.existing = []
    state.result = (cid) => [answered(cid)]
    const progress: string[] = []
    assert.deepEqual(await api.send(peer, q, control(), (phase) => progress.push(phase)), {
      phase: 'reply',
      text: 'MATCHED',
    })
    assert.deepEqual(progress, ['sent'])
    assert.equal(attempts().length, 1)
  },
)

test('live Codex rejects stale first-turn pins and unrelated history failures', unix, async (t) => {
  const { api, peer, state, attempts } = await fixture(t)
  state.headersError = noTurns(id)
  assert.equal((await api.send(peer, q, control(), () => assert.fail())).phase, 'rejected')
  state.peers.set(id, blank)
  const target = (await api.discover(control()))[0]!
  const send = () => api.send(target, q, control(), () => assert.fail())
  for (const changed of [
    { path: '/new' + blank.path },
    { path: null },
    { sessionId: randomUUID() },
    { preview: 'someone started the thread' },
    { canAcceptDirectInput: false },
  ]) {
    state.peers.set(id, { ...blank, ...changed })
    assert.equal((await send()).phase, 'rejected')
  }
  state.peers.set(id, blank)
  for (const err of [noTurns(randomUUID()), 'history unavailable', '']) {
    state.headersError = err
    assert.equal((await send()).phase, 'rejected')
  }
  assert.equal(attempts().length, 0)
})

test(
  'live Codex waits for its own queued input, not the most recent reply or async commentary',
  unix,
  async (t) => {
    const { api, peer, state, attempts, calls } = await fixture(t)
    state.peers.set(id, { ...direct, id, status: { type: 'active', activeFlags: [] } })
    const phases: string[] = []
    assert.deepEqual(await api.send(peer, q, control(), (phase) => phases.push(phase)), {
      phase: 'reply',
      text: 'MATCHED',
    })
    assert.deepEqual(phases, ['queued'])
    assert.equal(attempts().length, 1)
    assert.deepEqual(attempts()[0]?.params, {
      threadId: id,
      clientUserMessageId: state.clientId,
      input: [{ type: 'text', text: q, text_elements: [] }],
    })
    assert.equal(calls.find((c) => c.params.itemsView === 'summary')?.params.limit, 2)
  },
)

test('live Codex never queues to unloaded, changed or no-longer-writable targets', unix, async (t) => {
  const { api, peer, state, attempts } = await fixture(t)
  const send = () => api.send(peer, q, control(), () => assert.fail())
  state.loaded = false
  assert.equal((await send()).phase, 'rejected')
  state.loaded = true
  for (const changed of [
    { createdAt: 42 },
    { cwd: '/elsewhere' },
    { canAcceptDirectInput: false },
    { id: randomUUID() },
  ]) {
    state.peers.set(id, { ...direct, id, ...changed })
    assert.equal((await send()).phase, 'rejected')
  }
  assert.equal(attempts().length, 0)
})

test(
  'live Codex does not reconnect or replay on rejection, lost acknowledgement, abort or ambiguous turn',
  unix,
  async (t) => {
    const { api, peer, state, attempts } = await fixture(t)
    const send = () => api.send(peer, q, control(), () => {})
    for (const outcome of ['unsupported', 'dropped', 'mismatch']) {
      state.outcome = outcome
      const result = await send()
      assert.equal(result.phase, outcome === 'unsupported' ? 'rejected' : 'unknown')
      assert.doesNotMatch(result.text, /private details/)
    }
    state.outcome = 'accepted'
    state.clientId = ''
    state.result = (cid) => [answered(cid, 'do not expose', 'edited')]
    assert.equal((await send()).phase, 'unknown')
    state.clientId = ''
    state.result = (cid) => [{ ...answered(cid), status: 'interrupted' }]
    assert.equal((await send()).phase, 'unknown')
    state.clientId = ''
    const stop = new AbortController()
    assert.equal((await api.send(peer, q, stop.signal, () => stop.abort())).phase, 'unknown')
    assert.equal(attempts().length, 6)
  },
)

test('live Codex refuses nonprivate sockets and symlinks to unverified endpoints', unix, async (t) => {
  const { api, path, dir, calls } = await fixture(t)
  calls.length = 0
  await chmod(path, 0o666)
  assert.deepEqual(await api.discover(control()), [])
  await chmod(path, 0o600)
  await chmod(dir, 0o777)
  assert.deepEqual(await api.discover(control()), [])
  await chmod(dir, 0o700)
  await rename(path, path + '.moved')
  await symlink(path + '.moved', path)
  assert.deepEqual(await api.discover(control()), [])
  assert.equal(calls.length, 0)
})
