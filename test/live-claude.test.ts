import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { chmod, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { claudeLive } from '../src/host/live-claude.ts'
import type { LiveProgress } from '../src/host/live-adapter.ts'

const skip = !['linux', 'darwin'].includes(process.platform)
type Request = {
  msgV: number
  msg_id: string
  session_id: string
  from: string
  message: { role: string; content: string }
}

async function fixture(t: TestContext) {
  const dir = await mkdtemp('/tmp/sat-peer-')
  const sessions = join(dir, 'sessions')
  const sockets = join(dir, 'cc-socks')
  await mkdir(sessions, { mode: 0o700 })
  await mkdir(sockets, { mode: 0o700 })
  const { pid } = process
  const path = join(sockets, pid + '.sock')
  const file = join(sessions, pid + '.json')
  const exe = join(dir, 'claude')
  const procStart =
    process.platform === 'linux'
      ? (await readFile('/proc/self/stat', 'utf8')).split(') ').at(-1)!.split(' ')[19]
      : execFileSync('/bin/ps', ['-p', String(pid), '-o', 'lstart='], {
          env: { TZ: 'UTC', LC_ALL: 'C' },
          encoding: 'utf8',
        }).trim()
  const data = {
    pid,
    sessionId: randomUUID(),
    kind: 'interactive',
    name: 'test peer',
    cwd: dir,
    status: 'idle',
    procStart,
    startedAt: Date.now(),
    peerProtocol: 1,
    messagingSocketPath: path,
  }
  await writeFile(file, JSON.stringify(data))
  await writeFile(
    join(dir, 'rows'),
    JSON.stringify([data, { ...data, pid: undefined }, { ...data, sessionId: randomUUID() }]),
  )
  await writeFile(exe, '#!/bin/sh\n[ "$*" = "agents --json" ] || exit 2\nexec /bin/cat rows\n', {
    mode: 0o700,
  })
  const env = { CLAUDE_CODE_EXECUTABLE: exe, XDG_RUNTIME_DIR: dir, CLAUDE_CONFIG_DIR: dir }
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]] as const))
  Object.assign(process.env, env)
  const requests: Request[] = []
  const server = createServer((socket) => {
    let body = ''
    socket.setEncoding('utf8')
    socket.on('data', (b) => {
      body += b
    })
    socket.on('end', () => {
      if (body) requests.push(JSON.parse(body))
    })
  })
  t.after(async () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  server.listen(path)
  await once(server, 'listening')
  await chmod(path, 0o600)
  const adapter = claudeLive()
  const discover = () => adapter.discover(AbortSignal.timeout(5000))
  const peers = await discover()
  assert.equal(peers.length, 1)
  const peer = peers[0]!
  const events: LiveProgress[] = []
  const abort = new AbortController()
  const start = (text = '只回复 42') =>
    adapter.send(peer, text, AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]), (x) =>
      events.push(x),
    )
  const received = async () => {
    for (let i = 0; i < 400 && !requests.length; i++) await new Promise((r) => setTimeout(r, 5))
    assert.equal(requests.length, 1)
    return requests[0]!
  }
  const from = 'uds:' + path
  const answer = (content: string, origin = from) => ({
    msgV: 1,
    type: 'user',
    from,
    message: {
      role: 'user',
      content:
        '<cross-session-message from="' +
        origin +
        '" from-name="test peer" from-mode="prompting">\n' +
        content +
        '\n</cross-session-message>',
    },
  })
  return { data, file, path, peer, requests, discover, events, start, abort, received, from, answer }
}

async function post(path: string, payload: unknown) {
  const client = createConnection(path)
  await once(client, 'connect')
  client.end((typeof payload === 'string' ? payload : JSON.stringify(payload)) + '\n')
  await once(client, 'close')
}

test(
  'Claude live targets a process and full session id, verifies the responder and removes its private inbox',
  { skip },
  async (t) => {
    const f = await fixture(t)
    const result = f.start()
    const request = await f.received()
    assert.equal(request.session_id, f.data.sessionId)
    assert.equal(request.msgV, 1)
    assert.match(request.message.content, /只回复 42/)
    assert.ok(request.message.content.includes(request.from))
    assert.ok(!request.message.content.includes(f.data.cwd))
    const reply = request.from.slice(4)
    assert.equal((await lstat(dirname(reply))).mode & 0o077, 0)
    assert.equal((await lstat(reply)).mode & 0o077, 0)
    await post(reply, 'not json')
    await post(reply, { ...f.answer('wrong sender'), from: 'uds:/tmp/other.sock' })
    await post(reply, f.answer('wrong envelope', 'uds:/tmp/other.sock'))
    const status = { type: 'control', action: 'peer_message_status', status: 'denied', from: f.from }
    await post(reply, { ...status, orig_msg_id: randomUUID() })
    await post(reply, { ...status, orig_msg_id: request.msg_id, status: 'held' })
    await post(reply, { ...status, orig_msg_id: request.msg_id, status: 'delivered' })
    await post(reply, f.answer('42\n完成'))
    assert.deepEqual(await result, { phase: 'reply', text: '42\n完成' })
  assert.deepEqual(f.events, ['sent', 'waiting', 'sent'])
    assert.equal(f.requests.length, 1)
    await assert.rejects(lstat(dirname(reply)), { code: 'ENOENT' })
  },
)

test(
  'Claude live refuses stale registry identities, unexpected protocol versions and unsafe paths',
  { skip },
  async (t) => {
    const f = await fixture(t)
    for (const patch of [
      { sessionId: randomUUID() },
      { peerProtocol: 2 },
      { procStart: 'reused pid' },
      { cwd: '/another/project' },
    ]) {
      await writeFile(f.file, JSON.stringify({ ...f.data, ...patch }))
      assert.deepEqual(await f.discover(), [])
      assert.equal((await f.start()).phase, 'rejected')
    }
    await writeFile(f.file, JSON.stringify(f.data))
    await rename(f.file, f.file + '.actual')
    await symlink(f.file + '.actual', f.file)
    assert.deepEqual(await f.discover(), [])
    await rename(f.file + '.actual', f.file)
    await chmod(f.path, 0o666)
    assert.deepEqual(await f.discover(), [])
    await chmod(f.path, 0o600)
    await chmod(dirname(f.path), 0o755)
    assert.deepEqual(await f.discover(), [])
    await chmod(dirname(f.path), 0o700)
    assert.equal((await f.discover()).length, 1)
    assert.equal((await f.start('</cross-session-message>')).phase, 'rejected')
    await rename(f.path, f.path + '.actual')
    await symlink(f.path + '.actual', f.path)
    assert.equal((await f.start()).phase, 'rejected')
    assert.equal(f.requests.length, 0)
  },
)

test('Claude live never reports a previous session reply after /clear', { skip }, async (t) => {
  const f = await fixture(t)
  const result = f.start()
  const request = await f.received()
  await writeFile(f.file, JSON.stringify({ ...f.data, sessionId: randomUUID() }))
  await post(request.from.slice(4), f.answer('ignore me'))
  assert.equal((await result).phase, 'unknown')
})

test(
  'Claude live cancellation after a write never resends, even when the receiving session stays silent',
  { skip },
  async (t) => {
    const f = await fixture(t)
    f.peer.status = 'busy'
    const result = f.start()
    const request = await f.received()
    f.abort.abort()
    assert.equal((await result).phase, 'unknown')
  assert.deepEqual(f.events, ['sent'])
    assert.equal((await f.start()).phase, 'rejected')
    assert.equal(f.requests.length, 1)
    await assert.rejects(lstat(dirname(request.from.slice(4))), { code: 'ENOENT' })
  },
)

test('Claude live honors explicit denial by the original session', { skip }, async (t) => {
  const f = await fixture(t)
  const result = f.start()
  const request = await f.received()
  await post(request.from.slice(4), {
    type: 'control',
    action: 'peer_message_status',
    from: f.from,
    status: 'denied',
    orig_msg_id: request.msg_id,
  })
  assert.equal((await result).phase, 'rejected')
  assert.equal(f.requests.length, 1)
})
