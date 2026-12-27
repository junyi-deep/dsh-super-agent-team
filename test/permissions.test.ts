import { test } from 'node:test'
import assert from 'node:assert/strict'
import { auditTurn } from '../src/host/bridge-capabilities.ts'
import { checkedOutput, type Output } from '../src/host/runtime.ts'

async function verifyPermissions(
  journal: Parameters<typeof auditTurn>[0],
  sid: string,
  events: Parameters<typeof auditTurn>[2],
  messageId: string,
  output: Output,
) {
  return checkedOutput(output, await auditTurn(journal, sid, events, messageId))
}

const events = [
  { type: 'user/message', time: 20, data: { id: 'm' } },
  { type: 'turn/end', time: 40 },
  { type: 'turn/end', time: 70 },
] as unknown as Parameters<typeof verifyPermissions>[2]
const answer: Output = { status: 'completed', text: 'answer', proof: 'abc', tokens: 7 }
const permission = (status: string, time = 30) => ({
  kind: 'permission',
  summaryCode: 'permission.card-decided',
  status,
  time,
})
const page = {
  sessionId: 's',
  entries: [permission('allow_once')],
  snapshotHead: 10,
  nextCursor: null,
  unreadableRecords: 0,
  hasMore: false,
}
function check(auditTimeline: NonNullable<Parameters<typeof verifyPermissions>[0]>['auditTimeline']) {
  return verifyPermissions({ auditTimeline }, 's', events, 'm', answer)
}

test('native ACP permission cards override turn completion without forwarding partial output', async () => {
  for (const status of ['reject_once', 'reject_always', 'cancelled']) {
    const out = await check(async () => ({ ...page, entries: [permission(status)] }))
    assert.equal(out.status, status === 'cancelled' ? 'cancelled' : 'failed')
    assert.equal(out.tokens, 7)
    assert.equal(out.proof, '')
    assert.doesNotMatch(out.text, /answer/)
  }
})

test('permissions in older and later turns, permitted operations and ordinary tool failures are unrelated', async () => {
  const entries = [
    permission('reject_always', 41),
    permission('allow_once'),
    permission('allow_always'),
    { ...permission('failed'), kind: 'tool' },
    permission('reject_once', 19),
  ]
  assert.deepEqual(await check(async () => ({ ...page, entries })), answer)
})

test('audit pagination pins the snapshot and fails closed on gaps, mismatches or a stalled cursor', async () => {
  const out = await check(async (id, q) => {
    assert.equal(id, 's')
    assert.equal(q.view, 'operations')
    assert.equal(q.newestFirst, true)
    if (!q.beforeSeq) return { ...page, hasMore: true, nextCursor: 5 }
    assert.equal(q.snapshotHead, 10)
    assert.equal(q.beforeSeq, 5)
    return { ...page, entries: [permission('reject_once')] }
  })
  assert.equal(out.status, 'failed')
  for (const overrides of [
    { unreadableRecords: 1 },
    { sessionId: 'other' },
    { hasMore: true, nextCursor: 4 },
  ]) {
    assert.equal((await check(async () => ({ ...page, ...overrides }))).status, 'unknown')
  }
  assert.equal(
    (
      await check(async () => {
        throw Error('offline')
      })
    ).status,
    'unknown',
  )
})

test('a native error after rejection keeps the permission explanation', async () => {
  const failed = { ...answer, status: 'failed' as const }
  const denied = await verifyPermissions(
    { auditTimeline: async () => ({ ...page, entries: [permission('reject_once')] }) },
    's',
    events,
    'm',
    failed,
  )
  assert.equal(denied.status, 'failed')
  assert.match(denied.text, /未获批准/)
  assert.doesNotMatch(denied.text, /answer/)
  assert.equal(denied.proof, '')
})
