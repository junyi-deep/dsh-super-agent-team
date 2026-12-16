import assert from 'node:assert/strict'
import { test } from 'node:test'

const { manualGoalResume } = await import(new URL('../scripts/acp-command-bridge.mjs', import.meta.url).href)
test('only the freshly resumed goal step can request original-session recovery', () => {
  const source = { kind: 'goal', goalId: 'g', revision: 3, round: 9 }
  const message = { id: 'new', source }
  const change = {
    type: 'goal/change',
    data: { operation: 'resume', roundsStarted: 8, goal: { id: 'g', phase: 'active', revision: 3 } },
  }
  const turn = { type: 'turn/start', data: { turn: 24 } }
  const input = [turn, { type: 'step/start', seq: 250 }, { type: 'user/message', data: message }]
  const proof = { turn: 24, step: 1, startSeq: 250, acceptedMessageIds: ['new'] }
  const session = (events: unknown[]) => ({ identity: { snapshotEvents: () => events } })
  const s = session([change, ...input])
  assert.ok(manualGoalResume(s, [message], proof))
  assert.ok(manualGoalResume(s, [message, { source: { kind: 'time-context' } }], proof))
  assert.ok(!manualGoalResume(s, [message, { source: { kind: 'plugin' } }], proof))
  assert.ok(!manualGoalResume(s, [message], { ...proof, acceptedMessageIds: ['old'] }))
  assert.ok(!manualGoalResume(s, [message], { ...proof, step: 2 }))
  assert.ok(!manualGoalResume(s, [{ ...message, source: { ...source, round: 10 } }], proof))
  assert.ok(!manualGoalResume(session(input), [message], proof))
  assert.ok(!manualGoalResume(session([change, turn, ...input]), [message], proof))
  for (const patch of [
    { operation: 'create' },
    { roundsStarted: 7 },
    { goal: { ...change.data.goal, revision: 2 } },
  ]) {
    assert.ok(
      !manualGoalResume(
        session([{ ...change, data: { ...change.data, ...patch } }, ...input]),
        [message],
        proof,
      ),
    )
  }
})

const { interruptedRecovery, reconnectInterrupted } = await import(
  new URL('../scripts/acp-recovery.mjs', import.meta.url).href
)
const state = Object.freeze({
  kind: 'healthy',
  dshSessionId: 's',
  acpSessionId: 'original',
  generation: 5,
  provider: 'acp-claude',
})
test('explicit reconnect retains the interrupted dispatch only for the same idle original binding', async () => {
  const written: unknown[] = []
  const adapter = {
    ...store,
    readRecoveryState: async () => state,
    writeRecoveryState: async (v: unknown) => written.push(v),
  }
  const binding = { provider: state.provider, agentSessionId: state.acpSessionId, generation: 5 }
  const idle = () => {}
  await reconnectInterrupted(adapter, 's', state, { ...binding, generation: 6 }, 20, idle)
  await assert.rejects(
    reconnectInterrupted(adapter, 's', state, binding, 20, () => {
      throw Error('busy')
    }),
  )
  await assert.rejects(
    reconnectInterrupted(
      { ...adapter, readRecoveryState: async () => undefined },
      's',
      state,
      binding,
      20,
      idle,
    ),
  )
  assert.equal(written.length, 0)
  const view = await reconnectInterrupted(adapter, 's', state, binding, 20, idle)
  assert.equal(view.kind, 'outcome-unknown')
  assert.equal(view.cause, 'transport-disconnected')
  assert.equal(view.disconnectedDispatchKey, 'k')
  assert.deepEqual(written, [view])
})
const entry = {
  dshSessionId: 's',
  provider: state.provider,
  state: 'dispatch-uncertain',
  key: 'k',
  createdAt: 10,
}
const store = {
  readUncertainDispatchKey: async () => 'k',
  readDispatch: async () => entry,
}

test('a pre-restart dispatch exposes native recovery without changing the binding or ledger', async () => {
  const view = await interruptedRecovery(store, 's', state, 20)
  assert.equal(view.kind, 'outcome-unknown')
  assert.equal(view.cause, 'dispatch-unconfirmed')
  assert.equal(view.acpSessionId, state.acpSessionId)
  assert.equal(view.disconnectedDispatchKey, 'k')
})
test('active prompts, provider changes and existing recovery decisions keep their own state', async () => {
  assert.equal(await interruptedRecovery(store, 's', state, 9), state)
  for (const patch of [{ provider: 'other' }, { state: 'settled' }, { dshSessionId: 'else' }]) {
    const stale = { ...store, readDispatch: async () => ({ ...entry, ...patch }) }
    assert.equal(await interruptedRecovery(stale, 's', state, 20), state)
  }
  const blocked = { ...state, kind: 'reconciliation-required' }
  assert.equal(await interruptedRecovery({}, 's', blocked, 20), blocked)
})
