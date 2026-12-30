import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

const { manualGoalResume } = await import(new URL('../scripts/acp-command-bridge.mjs', import.meta.url).href)
test('only the freshly resumed goal step can request original-session recovery', async () => {
  const source = { kind: 'goal', goalId: 'g', revision: 3, round: 9 }
  const message = { id: 'new', source }
  const change = {
    type: 'goal/change',
    data: { operation: 'resume', roundsStarted: 8, goal: { id: 'g', phase: 'active', revision: 3 } },
  }
  const turn = { type: 'turn/start', data: { turn: 24 } }
  const input = [turn, { type: 'step/start', seq: 250 }, { type: 'user/message', data: message }]
  const proof = { turn: 24, step: 1, startSeq: 250, acceptedMessageIds: ['new'] }
  const session = (events: unknown[]) => ({
    identity: {
      seq: events.length,
      readEvents: async (start: number, end: number) => events.slice(start, end),
    },
  })
  const s = session([change, ...input])
  assert.ok(await manualGoalResume(s, [message], proof))
  assert.ok(await manualGoalResume(s, [message, { source: { kind: 'time-context' } }], proof))
  assert.ok(!(await manualGoalResume(s, [message, { source: { kind: 'plugin' } }], proof)))
  assert.ok(!(await manualGoalResume(s, [message], { ...proof, acceptedMessageIds: ['old'] })))
  assert.ok(!(await manualGoalResume(s, [message], { ...proof, step: 2 })))
  assert.ok(!(await manualGoalResume(s, [{ ...message, source: { ...source, round: 10 } }], proof)))
  assert.ok(!(await manualGoalResume(session(input), [message], proof)))
  assert.ok(!(await manualGoalResume(session([change, turn, ...input]), [message], proof)))
  const changed = session([change, ...input])
  const resolving = manualGoalResume(changed, [message], proof)
  changed.identity.seq++
  assert.ok(!(await resolving))
  for (const patch of [
    { operation: 'create' },
    { roundsStarted: 7 },
    { goal: { ...change.data.goal, revision: 2 } },
  ]) {
    assert.ok(
      !(await manualGoalResume(
        session([{ ...change, data: { ...change.data, ...patch } }, ...input]),
        [message],
        proof,
      )),
    )
  }
})

// Exercise the real 0.4 SQLite guard. The adapter now owns both idle
// projection and the compare-and-swap transaction on explicit reconnect.
const adapter = import.meta.resolve('@zaimokuza/dsh-acp-adapter/package.json')
const { createAcpSidecar, permitsLaunchVerification } = await import(
  new URL('./lib/persistence/sidecar.js', adapter).href
)
const binding = {
  agentSessionId: 'original',
  generation: 5,
  provider: 'acp-claude',
  profileId: 'claude',
  canonicalCwd: process.cwd(),
  launchFingerprint: { command: 'claude', args: [], envKeys: [] },
  agent: { name: 'Claude Code' },
  protocolVersion: 1,
  capabilityHash: 'capabilities',
  configHash: 'config',
  bindingEpoch: 1,
  committedPromptOrdinal: 1,
  historyBaseSeq: 0,
  establishedAt: 1,
  dshCommittedSeq: 1,
}
const state = {
  kind: 'healthy',
  dshSessionId: 's',
  acpSessionId: binding.agentSessionId,
  generation: binding.generation,
  provider: binding.provider,
  updatedAt: 1,
}
async function interrupted(t: TestContext, provider = state.provider) {
  const root = await mkdtemp(join(tmpdir(), 'sat-recovery-'))
  let store = createAcpSidecar({ root })
  t.after(async () => {
    store.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await store.append('s', { kind: 'binding', data: binding })
  await store.writeRecoveryState(state)
  await store.beginDispatch({
    dshSessionId: 's',
    provider,
    state: 'dispatch-uncertain',
    key: 'k',
    model: 'current',
    createdAt: 10,
  })
  store.dispose()
  store = createAcpSidecar({ root })
  return store
}

test('explicit reconnect keeps an uncertain dispatch and requires the same binding and recovery decision', async (t) => {
  const store = await interrupted(t)
  await assert.rejects(store.commitOriginalReconnect('s', { ...binding, generation: 6 }, state, 'k', 'load'))
  await assert.rejects(store.commitOriginalReconnect('s', binding, state, 'other', 'load'))
  await assert.rejects(store.commitOriginalReconnect('s', binding, { ...state, updatedAt: 2 }, 'k', 'load'))
  assert.deepEqual(await store.readRecoveryState('s'), state)
  await store.commitOriginalReconnect('s', binding, state, 'k', 'load')
  const next = await store.readRecoveryState('s')
  assert.equal(next.kind, 'outcome-unknown')
  assert.equal(next.lastUserAction, 'retry-original')
  assert.equal(next.disconnectedDispatchKey, 'k')
  assert.equal(await store.readUncertainDispatchKey('s'), 'k')
})
test('only idle reads project an unconfirmed dispatch without changing the binding or ledger', async (t) => {
  const store = await interrupted(t)
  const view = await store.readRecoveryState('s', 'idle')
  assert.equal(view.kind, 'outcome-unknown')
  assert.equal(view.cause, 'dispatch-unconfirmed')
  assert.equal(view.acpSessionId, 'original')
  assert.equal(view.disconnectedDispatchKey, 'k')
  assert.deepEqual(await store.readRecoveryState('s'), state)
  assert.equal(await store.readUncertainDispatchKey('s'), 'k')
  assert.equal(permitsLaunchVerification(view, 's', binding, 'k'), false)
  assert.equal(permitsLaunchVerification(view, 's', binding, 'k', 'retry-original'), true)
})
test('cross-provider and superseded recovery states cannot be retried as the original', async (t) => {
  const store = await interrupted(t, 'acp-other')
  const view = await store.readRecoveryState('s', 'idle')
  assert.equal(view.acpSessionId, undefined)
  assert.equal(permitsLaunchVerification(view, 's', binding, 'k', 'retry-original'), false)
  const blocked = { ...state, kind: 'reconciliation-required' }
  await store.writeRecoveryState(blocked)
  assert.equal(await store.blockUnconfirmedAutoResume('s'), true)
  assert.deepEqual(await store.readRecoveryState('s', 'idle'), blocked)
})
