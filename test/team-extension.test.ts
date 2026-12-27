import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fresh, state, type Catalog } from '../src/shared/schema.ts'
import { applyCommand } from '../src/host/board.ts'
import { normalizeDesk, runDesk } from '../src/host/desk.ts'
import { teamExtension } from '../src/host/team-extension.ts'
import { publicState } from '../src/host/intake.ts'
import { Engine } from '../src/host/engine.ts'
import type { Host } from '../src/host/runtime.ts'

async function setup() {
  const db = fresh()
  const c: Catalog = {
    workspaces: [{ id: 'w', title: 'test', path: '/tmp' }],
    providers: [],
    sessions: [
      {
        id: 'lead',
        wid: 'w',
        provider: 'dsh',
        model: 'local',
        pending: 0,
        running: false,
        child: false,
        archived: false,
        title: 'test',
      },
    ],
  }
  const tid = applyCommand(db, c, {
    action: 'team',
    workspace: 'w',
    sid: 'lead',
    title: 'test',
    mode: 'plan',
  })
  normalizeDesk(db)
  const abort = new AbortController()
  const host = { catalog: async () => c } as Host
  const engine = new Engine(host, db, async () => {})
  const { service, notify } = teamExtension(engine, abort.signal)
  const { botId, target } = (await service.listBots())[0]!
  const source = {
    connector: 'custom',
    tenant: 'one',
    account: 'bot',
    kind: 'group' as const,
    conversation: 'group-id-123',
    sender: 'u1',
    thread: 'A',
  }
  const submit = {
    kind: 'submit' as const,
    binding: { botId, target },
    source,
    messageId: 'm1',
    text: 'review',
  }
  return { engine, tid, c, service, notify, abort, submit }
}

test('custom connector retries share one reviewed ticket across restarts, private routing never reaches the client', async () => {
  const { service, engine, submit, c } = await setup()
  const [a, b] = await Promise.all([service.change(submit), service.change(submit)])
  assert.equal(a.ticket, b.ticket)
  assert.equal(a.duplicate, false)
  assert.equal(b.duplicate, true)
  assert.equal(a.status, 'pending')
  await assert.rejects(service.change({ ...submit, text: 'new text' }))
  const view = await engine.snapshot()
  assert.equal(view.data.teams[0]!.missions?.length, 1)
  assert.equal(view.data.jobs.length, 0)
  assert(!JSON.stringify(publicState(view.data)).includes('group-id-123'))
  const restored = teamExtension(
    new Engine({ catalog: async () => c } as Host, state.parse(view.data), async () => {}),
    new AbortController().signal,
  ).service
  assert.equal((await restored.change(submit)).ticket, a.ticket)
  const other = await restored.change({ ...submit, messageId: 'm2' })
  assert.notEqual(other.ticket, a.ticket)
})
test('follow-ups stay scoped, cannot cancel without review or follow a replaced target', async () => {
  const { service, engine, submit, c, tid, notify, abort } = await setup()
  const { ticket } = await service.change(submit)
  const q = { ticket, source: submit.source, binding: submit.binding }
  for (const key of ['sender', 'tenant', 'conversation', 'thread', 'connector', 'account']) {
    await assert.rejects(service.getStatus({ ...q, source: { ...q.source, [key]: 'changed' } }))
  }
  await service.change({ ...q, kind: 'append', messageId: 'a', text: 'extra' })
  assert.equal((await engine.snapshot()).data.teams[0]!.missions![0]!.pending, 'review\nextra')
  await service.change({ ...q, kind: 'requestCancel', messageId: 'cancel' })
  assert.equal((await service.getStatus(q)).status, 'attention')
  const root = (await engine.snapshot()).data.teams[0]!.missions![0]!
  assert.equal(root.cancelRequested, true)
  assert(!root.dismissed)
  await engine.workflowWrite((s, c) =>
    runDesk(s, c, { action: 'resolveCancel', tid, mid: root.id, cancel: true, revision: s.revision }),
  )
  assert.equal((await service.getStatus(q)).status, 'cancelled')
  c.sessions[0]!.model = 'changed'
  await assert.rejects(service.getStatus(q))
  let count = 0
  const stop = service.onChanged(() => {
    count++
  })
  notify()
  await new Promise((r) => setImmediate(r))
  assert.equal(count, 1)
  stop()
  notify()
  await new Promise((r) => setImmediate(r))
  assert.equal(count, 1)
  abort.abort()
  await assert.rejects(service.listBots())
})
