import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkedOutput, type Output } from '../src/host/runtime.ts'

const answer: Output = { status: 'completed', text: 'answer', proof: 'abc', tokens: 7 }

test('only verified Bridge receipts let Team forward a completed turn and its proof', () => {
  assert.deepEqual(checkedOutput(answer, 'verified'), answer)
  for (const verdict of ['failed', 'cancelled', 'unknown'] as const) {
    const out = checkedOutput(answer, verdict)
    assert.equal(out.status, verdict)
    assert.equal(out.tokens, 7)
    assert.equal(out.proof, '')
    assert.doesNotMatch(out.text, /answer/)
  }
})

test('a native error after rejection keeps the permission explanation', () => {
  const failed = { ...answer, status: 'failed' as const }
  const denied = checkedOutput(failed, 'failed')
  assert.equal(denied.status, 'failed')
  assert.match(denied.text, /未获批准/)
  assert.doesNotMatch(denied.text, /answer/)
  assert.equal(denied.proof, '')
  assert.deepEqual(checkedOutput(failed, 'unknown'), failed)
})

test('Bridge cannot upgrade a cancelled, unconfirmed or failed native turn to success', () => {
  for (const status of ['unknown', 'cancelled', 'failed'] as const) {
    const turn = { ...answer, status, proof: '', text: 'stopped' }
    assert.deepEqual(checkedOutput(turn, 'verified'), turn)
  }
})
