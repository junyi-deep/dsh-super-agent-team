import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import { applyCommand } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import { normalizeDesk, runDesk } from '../src/host/desk.ts'
import { assertExternal, publicState, retiredInbox } from '../src/host/intake.ts'
import type { Host } from '../src/host/runtime.ts'
import { fresh, state, type Catalog, type State } from '../src/shared/schema.ts'
import { deskAction } from '../src/shared/desk.ts'
import type { BotInbox } from '../src/shared/intake.ts'

const actor = {
  channel: 'test',
  tenant: 'acme',
  account: 'robot',
  kind: 'group' as const,
  conversation: 'group-9',
  sender: 'member-7',
}
const message = { messageId: 'e1', fromBot: false as const, text: '检查订单', replyRef: 'opaque-reply' }
const fixture = (count = 1) => {
  const c: Catalog = {
    sessions: ['lead', 'other'].map((id) => ({
      id,
      wid: 'w',
      title: id,
      provider: 'acp-claude',
      model: 'test',
      pending: 0,
      running: false,
      child: false,
      archived: false,
    })),
    workspaces: [{ id: 'w', title: 'demo', path: '/demo' }],
    providers: [],
  }
  const s = fresh()
  const botId = applyCommand(s, c, { action: 'team', workspace: 'w', sid: 'lead', title: 'Payment' })!
  normalizeDesk(s)
  const token = 'a'.repeat(64)
  const source = { ...actor, token, thread: 'th-A' }
  const target = createHash('sha256')
    .update(JSON.stringify([botId, 'w', 'lead', 'acp-claude', 'test']))
    .digest('hex')
  const digest = createHash('sha256').update(token).digest('hex')
  // Seed the exact v1 shapes without relying on any live external connector.
  const route = { id: 'route', botId, ...actor, target, digest, paused: false, revoked: false }
  s.intake = { routes: [route], receipts: [], tickets: [], outbox: [] }
  const team = s.teams[0]!
  team.missions = []
  for (let i = 0; i < count; i++) {
    const id = 'ticket-' + i,
      mission = 'm-' + i,
      code = 'SAT-' + (i + 1)
    const ref = { botId, mission, routeId: route.id }
    team.missions.push({
      id: mission,
      code,
      created: 0,
      title: '历史工单',
      pending: message.text,
      request: message.text,
      external: id,
    })
    s.intake.tickets.push({ ...ref, id, code, replyRef: message.replyRef, status: '待 DSH 确认', at: 0 })
    s.intake.receipts.push({ ticketId: id, key: 'legacy-' + i, fingerprint: 'prior' })
    s.intake.outbox.push({
      ...ref,
      id: 'reply-' + i,
      ticketId: id,
      state: 'pending',
      kind: 'status',
      text: '已收到',
      at: 0,
      lease: '',
      expires: 0,
    })
  }
  let current = s
  const create: Host['create'] = async (q) => {
    const id = 'isolated-' + c.sessions.length
    c.sessions.push({
      ...c.sessions[0]!,
      id,
      wid: q.workspace ?? '',
      provider: q.provider ?? '',
      model: q.model ?? '',
      title: q.title ?? '',
    })
    return id
  }
  function boot(send?: Host['send']) {
    const engine = new Engine(
      { catalog: async () => c, models: async () => ['test'], send, create } as unknown as Host,
      state.parse(structuredClone(current)),
      async (s) => {
        current = s
      },
    )
    return {
      engine,
      change: (fn: (s: State) => void) => engine.workflowWrite((s) => fn(s)),
    }
  }
  return {
    boot,
    source,
    token,
    route,
    botId,
    c,
    request: { ...source, ...message },
    read: () => current,
  }
}

test('v1 consumers load safely without any active inbound or outbound APIs', { timeout: 3000 }, async () => {
  const f = fixture()
  const ctx = new Context()
  const ready = Promise.withResolvers<BotInbox>()
  ctx.plugin({
    inject: ['superAgentTeamInbox'],
    apply(consumer: Context) {
      const service = consumer.get('superAgentTeamInbox')
      assert(service)
      ready.resolve(service)
    },
  })
  ctx.provide('superAgentTeamInbox', retiredInbox)
  const inbox = await ready.promise
  assert.equal(inbox.version, 1)
  assert.deepEqual(await inbox.listBots(f.source), [])
  assert.equal(await inbox.poll(f.token), null)
  await assert.rejects(inbox.accept(f.request), /已停用/)
  await assert.rejects(inbox.append({ ...f.request, ref: 'SAT-1' }), /已停用/)
  await assert.rejects(inbox.requestCancel({ ...f.request, ref: 'SAT-1' }), /已停用/)
  await assert.rejects(inbox.getStatus({ ...f.source, ref: 'SAT-1' }), /已停用/)
  await assert.rejects(
    inbox.ack({ token: f.token, deliveryId: 'reply-0', lease: 'old', state: 'sent' }),
    /已停用/,
  )
  assert.equal(
    deskAction.safeParse({
      action: 'intake',
      revision: 0,
      value: { action: 'connect', botId: f.botId, ...actor },
    }).success,
    false,
  )
})

test('history survives reloads, no stale outbox data escapes or restarts', async () => {
  const f = fixture()
  const before = structuredClone(f.read().intake)
  const { engine } = f.boot()
  await engine.start()
  await engine.tick()
  await engine.close()
  const restored = state.parse(JSON.parse(JSON.stringify(f.read())))
  assert.deepEqual(restored.intake, before)
  const view = publicState(restored)
  assert.equal(view.intake, undefined)
  assert.equal(view.teams[0]?.missions?.[0]?.code, 'SAT-1')
  assert(!JSON.stringify(view).includes(f.route.digest))
  assert(!JSON.stringify(view).includes(message.replyRef))
  const t = restored.teams[0]!
  assertExternal(restored, f.c, t, t.missions![0]!)
  f.c.sessions[0]!.provider = 'acp-pi'
  assert.throws(() => assertExternal(restored, f.c, t, t.missions![0]!))
})

test('owner gates external work twice even on an autonomous team', async () => {
  const f = fixture()
  f.read().teams[0]!.mode = 'auto'
  f.read().teams[0]!.autoApprovePlans = true
  const calls: string[] = []
  const targets: string[] = []
  const { engine } = f.boot(async (sid, body, _from, _provider, valid) => {
    targets.push(sid)
    assert(valid())
    calls.push(body)
    return {
      stop: () => true,
      finished: Promise.resolve({
        status: 'completed',
        text: JSON.stringify({ tasks: [{ title: '检查', sid: 'lead', text: '模拟验证' }] }),
        tokens: 3,
        proof: '',
      }),
    }
  })
  await engine.tick()
  assert.equal(calls.length, 0)
  const mid = f.read().teams[0]!.missions![0]!.id
  await engine.workflowWrite((s, c) =>
    runDesk(s, c, { action: 'start', tid: f.botId, mid, revision: s.revision }),
  )
  await engine.tick()
  await new Promise((resolve) => setImmediate(resolve))
  await engine.tick()
  assert.equal(calls.length, 1)
  const tasks = f.read().teams[0]!.tasks
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0]!.mission, mid)
  assert.equal(tasks[0]!.approved, false)
  assert.equal(f.read().intake!.outbox.length, 1)
  assert(!calls[0]!.includes(f.token))
  assert(!calls[0]!.includes(message.replyRef))
  assert.deepEqual(targets, ['isolated-2'])
  assert.deepEqual(f.read().teams[0]!.missions![0]!.isolated, [{ member: 'lead', sid: targets[0] }])
  await engine.command({ action: 'plan', team: f.botId, mission: mid, revision: f.read().revision })
  await engine.tick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(targets, ['isolated-2', 'isolated-2'])
  assert.equal(f.read().teams[0]!.tasks[0]!.phase, 'done')
  assert.equal(f.read().intake!.outbox.length, 1)
  await engine.close()
})

test('different external tickets never share planner history, even in the same thread', async () => {
  const f = fixture(2)
  const targets: string[] = []
  const { engine } = f.boot(async (sid) => {
    targets.push(sid)
    return {
      stop: () => true,
      finished: Promise.resolve({
        status: 'completed',
        text: JSON.stringify({ tasks: [{ title: '检查', sid: 'lead', text: '模拟验证' }] }),
        tokens: 0,
        proof: '',
      }),
    }
  })
  for (const { id: mid } of f.read().teams[0]!.missions!) {
    await engine.workflowWrite((s, c) =>
      runDesk(s, c, { action: 'start', tid: f.botId, mid, revision: s.revision }),
    )
    await engine.tick()
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.deepEqual(targets, ['isolated-2', 'isolated-3'])
  for (const sid of targets) {
    const row = f.c.sessions.find((s) => s.id === sid)!
    assert.equal(row.wid, 'w')
    assert.equal(row.provider, 'acp-claude')
    assert.equal(row.model, 'test')
  }
  await engine.close()
})

test('revocation also stops an approved job before it reaches the host', async () => {
  const f = fixture()
  let calls = 0
  const { change, engine } = f.boot(async () => {
    calls++
    return undefined
  })
  const mid = f.read().teams[0]!.missions![0]!.id
  await engine.workflowWrite((s, c) =>
    runDesk(s, c, { action: 'start', tid: f.botId, mid, revision: s.revision }),
  )
  await change((s) => {
    s.intake!.routes[0]!.revoked = true
  })
  await engine.tick()
  assert.equal(calls, 0)
  assert.equal(f.c.sessions.length, 2)
  assert.equal(f.read().jobs[0]!.phase, 'unknown')
  await engine.close()
})
