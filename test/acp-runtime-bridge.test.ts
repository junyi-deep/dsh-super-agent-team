import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const {
  advertiseAtomicSteering,
  buildRuntimeBridge,
  compactReceipt,
  compactionStatus,
  runtimeView,
  turnOutcome,
} = await import(new URL('../scripts/acp-runtime-bridge.mjs', import.meta.url).href)
const { reserveSteering } = await import(new URL('../scripts/acp-recovery.mjs', import.meta.url).href)
const root = dirname(fileURLToPath(import.meta.resolve('@zaimokuza/dsh-acp-adapter/package.json')))
const dest = await mkdtemp(join(dirname(root), '.sat-runtime-'))
const moduleAt = (file: string) => import(pathToFileURL(join(dest, 'lib', file + '.js')).href)
before(async () => {
  await writeFile(join(dest, 'package.json'), '{"type":"module"}')
  await cp(join(root, 'lib'), join(dest, 'lib'), {
    recursive: true,
    filter: (file) => !file.endsWith('.map') && !file.endsWith('.d.ts'),
  })
  await buildRuntimeBridge(dest)
})
after(() => rm(dest, { recursive: true, force: true }))

test('only pinned bridges implementing atomic refusal may advertise steering', async () => {
  for (const [name, entry] of [
    ['codex-acp', 'index'],
    ['claude-agent-acp', 'v1/acp-agent'],
  ] as const) {
    const dir = dirname(fileURLToPath(import.meta.resolve('@agentclientprotocol/' + name + '/package.json')))
    const text = await readFile(join(dir, 'dist', entry + '.js'), 'utf8')
    assert.match(advertiseAtomicSteering(text), /supported: true, idleBehavior: "promptRequired"/)
    assert.throws(() => advertiseAtomicSteering(text.replaceAll('noRunningTurn', 'other')))
  }
})

test('steering requires atomic idle refusal, a live dispatch proof, and a positive ACK', async () => {
  const { AcpClientConnection } = await moduleAt('protocol/v1/connection')
  const connection = Object.create(AcpClientConnection.prototype)
  const calls: unknown[] = []
  let response = 'injected'
  let closed = false
  connection.close = async () => {
    closed = true
  }
  const prompt = [{ type: 'text', text: 'follow up' }]
  connection.rpc = (_method: string, send: (agent: unknown) => unknown) =>
    send({
      request(method: string, params: unknown) {
        calls.push({ method, params })
        return { outcome: response }
      },
    })
  const steering: { supported: boolean; idleBehavior?: string } = { supported: true }
  connection.negotiated = { _meta: { steering } }
  assert.equal(await connection.steer('n', prompt), 'promptRequired')
  steering.idleBehavior = 'promptRequired'
  assert.equal(await connection.steer('n', prompt, () => false), 'promptRequired')
  await assert.rejects(
    connection.steer('n', prompt, () => {
      throw Error('duplicate')
    }),
    { remoteRequestSent: false },
  )
  assert.equal(calls.length, 0)
  assert.equal(await connection.steer('n', prompt, () => true), 'injected')
  assert.deepEqual(calls, [
    {
      method: '_session/steering',
      params: { sessionId: 'n', prompt, _meta: { steering: { idleBehavior: 'promptRequired' } } },
    },
  ])
  response = 'promptRequired'
  assert.equal(await connection.steer('n', prompt), 'promptRequired')
  assert.equal(closed, false)
  response = 'startedNewTurn'
  await assert.rejects(connection.steer('n', prompt), { remoteRequestSent: true })
  assert.equal(closed, true)
  assert.equal(calls.length, 3, 'Never retry an uncertain steer')
})

test('an interrupted dispatch rejects every prior message, including steered inputs after restart', async (t) => {
  const { createAcpSidecar } = await moduleAt('persistence/sidecar')
  const { DispatchLedger } = await moduleAt('runtime/session/dispatch-ledger')
  const dir = await mkdtemp(join(tmpdir(), 'sat-runtime-'))
  let store = createAcpSidecar({ root: dir })
  t.after(async () => {
    store.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  const sid = 's1',
    key = 'dispatch',
    provider = 'acp-codex'
  const proof = (startSeq: number, anchorMessageId: string, turn = 1) => ({
    turn,
    startSeq,
    anchorMessageId,
    acceptedMessageIds: [anchorMessageId],
  })
  const row = {
    dshSessionId: sid,
    key,
    provider,
    model: 'current',
    createdAt: 10,
    state: 'dispatch-uncertain',
    provenance: { ...proof(1, 'a'), confirmedAgentModel: 'test' },
  }
  await store.beginDispatch(row)
  const append = (next: unknown) => reserveSteering(store, sid, key, provider, next)
  assert.ok(append(proof(3, 'b')))
  assert.throws(() => append(proof(4, 'b')))
  assert.throws(() => append(proof(2, 'c')))
  assert.throws(() => append(proof(5, 'c', 2)))
  assert.throws(() => append(proof(5, 'z'.repeat(33000))))
  assert.throws(() => reserveSteering(store, sid, key, 'acp-claude', proof(5, 'c')))
  assert.ok(append(proof(6, 'c')))
  store.dispose()
  store = createAcpSidecar({ root: dir })
  const pending = await store.readDispatch(sid, key)
  assert.deepEqual(pending.provenance, {
    ...row.provenance,
    acceptedMessageIds: ['a', 'b', 'c'],
    steeringSeq: 6,
    steeringAnchor: 'c',
  })
  const ledger = new DispatchLedger({ read: store.readDispatch.bind(store) })
  for (const id of ['a', 'b', 'c']) {
    assert.equal(await ledger.interruptedBefore(sid, key, provider, proof(9, id, 2)), undefined)
  }
  assert.equal(await ledger.interruptedBefore(sid, key, provider, proof(9, 'd', 2)), key)
  await store.settleDispatch(sid, key)
  assert.equal(append(proof(10, 'd')), false)
  assert.deepEqual((await store.readDispatch(sid, key)).provenance, pending.provenance)
})

test('only a confirmed cancellation is terminal, child usage and compaction cannot affect the parent', async () => {
  const { AcpSessionRuntime } = await moduleAt('runtime/session/session-runtime')
  const owner = {}
  const runtime = new AcpSessionRuntime({})
  runtime.sessionId = 'parent'
  const adapter = {
    runtimeForSession: () => runtime,
    runtimeOwners: new WeakMap([[runtime, owner]]),
    sessionOf: () => ({ identity: owner }),
  }
  const peek = () => runtimeView(adapter, 's')
  const usage = { sessionUpdate: 'usage_update', used: 400, size: 800, cost: { amount: 12, currency: 'USD' } }
  const compact = (status: string) => ({ sessionUpdate: 'compaction_update', status, compactionId: '1' })
  runtime.applyUpdate({ sessionId: 'child', update: usage })
  runtime.applyUpdate({ sessionId: 'child', update: compact('completed') })
  assert.deepEqual(peek(), { turn: 'idle', followup: 'none', steering: false, compact: false })
  runtime.applyUpdate({ sessionId: 'parent', update: usage })
  runtime.applyUpdate({ sessionId: 'parent', update: compact('in_progress') })
  assert.deepEqual(peek().usage, { used: 400, size: 800 })
  assert.equal(peek().compaction, 'running')
  assert.equal(compactionStatus('running', compact('cancelled')), 'failed')
  assert.equal(compactionStatus('running', compact('completed')), 'completed')
  runtime.promptActive = true
  runtime.promptSignal = AbortSignal.abort()
  assert.equal(peek().turn, 'stopping')
  assert.equal(turnOutcome(false, undefined), 'idle')
  assert.equal(turnOutcome(true, undefined), 'unknown')
  assert.equal(turnOutcome(true, { stopReason: 'end_turn' }), 'finished')
  assert.equal(turnOutcome(true, { stopReason: 'cancelled' }), 'cancelled')
  adapter.runtimeOwners.set(runtime, {})
  assert.equal(peek(), null)
})

test('manual native compaction emits a receipt only on proof, private summaries never enter activities', async () => {
  const { activitiesForNotification } = await moduleAt('host/composition/notification-activities')
  for (const sessionUpdate of ['compaction_update', 'compaction_summary_chunk']) {
    const update = { sessionUpdate, status: 'completed', summary: 'private', compactionId: 'marker' }
    assert.deepEqual(activitiesForNotification({ sessionId: 's1', update }, 'fallback'), [])
  }
  const ok = { stopReason: 'end_turn' }
  assert.match(compactReceipt('/compact', ok, 'completed', 'auto'), /已压缩/)
  assert.match(compactReceipt('/compact focus on tests', ok, 'completed', 'en-US'), /compacted/)
  for (const command of [undefined, 'ordinary input', '/compacted', '/autocompact']) {
    assert.equal(compactReceipt(command, ok, 'completed', 'zh-CN'), undefined)
  }
  for (const state of ['running', 'failed', undefined])
    assert.equal(compactReceipt('/compact', ok, state), undefined)
  for (const stopReason of ['cancelled', 'refusal', 'max_tokens'])
    assert.equal(compactReceipt('/compact', { stopReason }, 'completed'), undefined)
})
