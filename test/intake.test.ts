import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { applyCommand } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import { normalizeDesk, dispatchExternal, runDesk } from '../src/host/desk.ts'
import { assertExternal, createIntake, manageIntake, publicState, syncIntake } from '../src/host/intake.ts'
import type { Host } from '../src/host/runtime.ts'
import { fresh, state, type Catalog, type State } from '../src/shared/schema.ts'
import type { BotInbox, IntakeAction } from '../src/shared/intake.ts'

const actor = {
  channel: 'test',
  tenant: 'acme',
  account: 'robot',
  kind: 'group' as const,
  conversation: 'group-9',
  sender: 'member-7',
}
const message = { messageId: 'e1', fromBot: false as const, text: '检查订单', replyRef: 'opaque-reply' }
const fixture = (thread?: string) => {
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
  const token = manageIntake(s, c, { action: 'connect', botId, ...actor, thread }).id!
  const route = s.intake!.routes[0]!
  const source = { ...actor, token, thread: thread ?? 'th-A' }
  let current = s
  let failed = false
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
        if (failed) throw Error('storage offline')
        current = s
      },
    )
    return {
      engine,
      inbox: createIntake(engine, dispatchExternal),
      owner: (a: IntakeAction) => engine.workflowWrite((s) => manageIntake(s, c, a)),
      change: (fn: (s: State) => void) =>
        engine.workflowWrite((s) => {
          fn(s)
          syncIntake(s)
        }),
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
    offline: (value: boolean) => {
      failed = value
    },
    ...boot(),
  }
}

test('a Cordis consumer loaded before the team plugin can submit a request and acknowledge its reply', { timeout: 3000 }, async () => {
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
  ctx.provide('superAgentTeamInbox', f.inbox)
  const inbox = await ready.promise
  assert.equal(inbox.version, 1)
  const [bot] = await inbox.listBots(f.source)
  assert.equal(bot?.botId, f.botId)
  const receipt = await inbox.accept(f.request)
  const status = await inbox.getStatus({ ...f.source, ref: receipt.code })
  assert.equal(status.ticketId, receipt.ticketId)
  const item = await inbox.poll(f.token)
  assert(item)
  assert.equal(item.replyRef, f.request.replyRef)
  await inbox.ack({ token: f.token, deliveryId: item.deliveryId, lease: item.lease, state: 'sent' })
  assert.equal(await inbox.poll(f.token), null)
})

test('intake commits draft, dedupe and safe reply atomically, including concurrent retries and restart', async () => {
  const f = fixture()
  assert.deepEqual(await f.inbox.listBots(f.source), [{ botId: f.botId, handle: 'payment', accepting: true }])
  f.offline(true)
  await assert.rejects(f.inbox.accept(f.request), /storage offline/)
  assert.equal(f.read().intake?.tickets.length, 0)
  f.offline(false)
  const receipts = await Promise.all([f.inbox.accept(f.request), f.inbox.accept(f.request)])
  assert.deepEqual(
    receipts.map((r) => r.state),
    ['accepted', 'duplicate'],
  )
  const first = receipts[0]!
  assert.equal(first.status, '待 DSH 确认')
  const { inbox } = f.boot()
  assert.deepEqual(await inbox.accept(f.request), { ...first, state: 'duplicate' })
  assert.equal(f.read().intake!.outbox.length, 1)
  assert.equal(f.read().teams[0]!.missions!.length, 1)
  const m = f.read().teams[0]!.missions![0]!
  assert.equal(first.code, m.code)
  assert.equal(m.external, first.ticketId)
  assert.equal(m.pending, message.text)
  assert.equal(f.read().jobs.length, 0)
  assert.equal(f.read().teams[0]!.tasks.length, 0)
  assert(!JSON.stringify(f.read()).includes(f.token))
  const redacted = state.parse(publicState(f.read()))
  assert(!JSON.stringify(redacted).includes(f.route.digest))
  assert(!JSON.stringify(redacted).includes(message.replyRef))
  assert.equal(redacted.intake!.receipts.length, 0)
  assert.equal(f.read().intake!.receipts.length, 1)
})

test('intake denies spoofed identity, ambiguous rules and cross-thread operations', async () => {
  const f = fixture('only')
  const { inbox, request, source } = f
  for (const override of [
    { token: '0'.repeat(64) },
    { channel: 'other' },
    { tenant: 'other' },
    { account: 'other' },
    { conversation: 'other' },
    { sender: 'other' },
    { thread: 'other' },
    { kind: 'dm' as const },
  ]) {
    await assert.rejects(inbox.accept({ ...request, ...override }))
  }
  await assert.rejects(inbox.accept({ ...request, fromBot: true as never }))
  await assert.rejects(inbox.accept({ ...request, action: 'approve' } as typeof request))
  await assert.rejects(f.owner({ action: 'connect', botId: f.botId, ...actor }), /重叠/)
  const { code } = await inbox.accept(request)
  await assert.rejects(inbox.accept({ ...request, text: 'new' }), /同一消息/)
  await assert.rejects(
    inbox.append({ ...source, ref: code, messageId: 'e1', text: 'hey', fromBot: false }),
    /同一消息/,
  )
  assert.equal(f.read().teams[0]!.missions!.length, 1)
  const all = fixture()
  const r = await all.inbox.accept(all.request)
  await assert.rejects(all.inbox.getStatus({ ...all.source, thread: 'other', ref: r.ticketId }))
  await assert.rejects(
    all.inbox.requestCancel({ ...all.source, thread: 'other', ref: r.code, messageId: '40', fromBot: false }),
  )
})

test('in-flight references remain accessible on pause and cannot move to a new leader or be resurrected by regrant', async () => {
  const f = fixture()
  const { inbox, source, request, token, route } = f
  const { ticketId, code } = await inbox.accept(request)
  await f.owner({ action: 'pause', id: route.id, paused: true })
  await assert.rejects(inbox.accept({ ...request, messageId: 'new' }), /暂不接单/)
  assert.equal((await inbox.accept(request)).state, 'duplicate')
  const append = { ...source, ref: code, messageId: 'e2', fromBot: false as const, text: '加入单测' }
  await inbox.append(append)
  await inbox.append(append)
  assert.equal(f.read().teams[0]!.missions![0]!.pending, '检查订单\n加入单测')
  await inbox.requestCancel({ ...source, ref: ticketId, messageId: 'e3', fromBot: false })
  assert.equal((await inbox.getStatus({ ...source, ref: code })).status, '已申请取消')
  assert.equal(f.read().teams[0]!.missions![0]!.cancelRequested, true)
  await f.change((s) => (s.teams[0]!.leader = 'other'))
  await assert.rejects(inbox.poll(token))
  await assert.rejects(inbox.getStatus({ ...source, ref: code }))
  await f.change((s) => (s.teams[0]!.leader = 'lead'))
  const t = f.read().teams[0]!
  assertExternal(f.read(), f.c, t, t.missions![0]!)
  await f.owner({ action: 'revoke', id: route.id })
  assert.throws(() => assertExternal(f.read(), f.c, t, t.missions![0]!))
  await assert.rejects(inbox.poll(token))
  const replacement = (await f.owner({ action: 'connect', botId: f.botId, ...actor })).id!
  await assert.rejects(inbox.accept({ ...request, token: replacement }))
  assert.equal(await inbox.poll(replacement), null)
})

test('delivery claims are exclusive, retries keep delivery id and late acknowledgments cannot settle a newer lease', async () => {
  const f = fixture()
  const { inbox, token } = f
  await inbox.accept(f.request)
  const replies = await Promise.all([inbox.poll(token), inbox.poll(token)])
  assert.equal(replies.filter(Boolean).length, 1)
  const item = replies.find(Boolean)!
  assert.equal(item.replyRef, message.replyRef)
  assert(!item.text.includes(message.text))
  const ack = { deliveryId: item.deliveryId, lease: item.lease, token }
  await inbox.ack({ ...ack, state: 'failed' })
  assert.equal(await inbox.poll(token), null)
  await f.owner({ action: 'retry', id: item.deliveryId })
  const retry = (await inbox.poll(token))!
  assert.equal(retry.deliveryId, item.deliveryId)
  assert.notEqual(retry.lease, item.lease)
  await assert.rejects(inbox.ack({ ...ack, state: 'sent' }))
  await inbox.ack({ ...ack, lease: retry.lease, state: 'duplicate' })
  await inbox.ack({ ...ack, lease: retry.lease, state: 'sent' })
  assert.equal(await inbox.poll(token), null)
  assert.equal(f.read().intake!.tickets.length, 1)
})

test('an expired lease requires reconciliation, and summary disclosure requires owner action after acceptance', async () => {
  const f = fixture()
  const { ticketId } = await f.inbox.accept(f.request)
  const share = { action: 'share' as const, id: ticketId, text: '已验证' }
  await assert.rejects(f.owner(share), /终验/)
  const claimed = await f.inbox.poll(f.token)
  assert(claimed)
  await f.change((s) => {
    const m = s.teams[0]!.missions![0]!
    m.accepted = true
    delete m.pending
    s.intake!.outbox[0]!.expires = Date.now() - 1
  })
  const { inbox, owner } = f.boot()
  assert.equal(await inbox.poll(f.token), null)
  assert.equal(f.read().intake!.outbox[0]!.state, 'unknown')
  await assert.rejects(owner({ action: 'retry', id: claimed.deliveryId }), /仅明确失败/)
  await owner({ action: 'resolve', id: claimed.deliveryId, sent: true })
  const done = await inbox.poll(f.token)
  assert(done)
  assert.match(done.text, /已完成/)
  await inbox.ack({ token: f.token, deliveryId: done.deliveryId, lease: done.lease, state: 'sent' })
  await owner(share)
  const result = await inbox.poll(f.token)
  assert(result)
  assert.match(result.text, /已验证/)
  assert.equal(result.replyRef, message.replyRef)
  await inbox.ack({
    token: f.token,
    deliveryId: result.deliveryId,
    lease: result.lease,
    state: 'stale-route',
  })
  assert.equal(await inbox.poll(f.token), null)
})

test('owner gates external work twice even on an autonomous team', async () => {
  const f = fixture()
  await f.change((s) => {
    s.teams[0]!.mode = 'auto'
    s.teams[0]!.autoApprovePlans = true
  })
  await f.inbox.accept(f.request)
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
  assert.equal(f.read().intake!.tickets[0]!.status, '待确认 · 0/1')
  assert(!calls[0]!.includes(f.token))
  assert(!calls[0]!.includes(message.replyRef))
  assert.deepEqual(targets, ['isolated-2'])
  assert.deepEqual(f.read().teams[0]!.missions![0]!.isolated, [{ member: 'lead', sid: targets[0] }])
  await engine.command({ action: 'plan', team: f.botId, mission: mid, revision: f.read().revision })
  await engine.tick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(targets, ['isolated-2', 'isolated-2'])
  assert.equal(f.read().teams[0]!.tasks[0]!.phase, 'done')
  assert.equal(f.read().intake!.tickets[0]!.status, '待终验 · 1/1')
})

test('different external tickets never share planner history, even in the same thread', async () => {
  const f = fixture()
  const targets: string[] = []
  const { inbox, engine } = f.boot(async (sid) => {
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
  for (const n of [1, 2]) {
    await inbox.accept({ ...f.request, messageId: 'msg' + n, replyRef: 'ref' + n })
    const mid = f.read().teams[0]!.missions!.at(-1)!.id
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
  const claims = await Promise.all([inbox.poll(f.token), inbox.poll(f.token)])
  assert.deepEqual(
    claims.map((c) => c?.replyRef),
    ['ref1', 'ref2'],
  )
})

test('revocation also stops an approved job before it reaches the host', async () => {
  const f = fixture()
  let calls = 0
  const { inbox, owner, engine } = f.boot(async () => {
    calls++
    return undefined
  })
  await inbox.accept(f.request)
  const mid = f.read().teams[0]!.missions![0]!.id
  await engine.workflowWrite((s, c) =>
    runDesk(s, c, { action: 'start', tid: f.botId, mid, revision: s.revision }),
  )
  await owner({ action: 'revoke', id: f.route.id })
  await engine.tick()
  assert.equal(calls, 0)
  assert.equal(f.c.sessions.length, 2)
  assert.equal(f.read().jobs[0]!.phase, 'unknown')
})

test('same-priority bots require an explicit target and concurrent routing cannot fan out a message', async () => {
  const f = fixture()
  let other = ''
  await f.change((s) => {
    other = applyCommand(s, f.c, { action: 'team', workspace: 'w', sid: 'other', title: 'Support' })!
  })
  const token = (await f.owner({ action: 'connect', botId: other, ...actor })).id!
  await assert.rejects(f.inbox.accept(f.request), /点名/)
  await assert.rejects(f.inbox.accept({ ...f.request, token }), /点名/)
  await assert.rejects(f.inbox.accept({ ...f.request, targetBotId: other }))
  await assert.rejects(f.inbox.accept({ ...f.request, token, targetBotId: f.botId }))
  const results = await Promise.allSettled([
    f.inbox.accept({ ...f.request, targetBotId: f.botId }),
    f.inbox.accept({ ...f.request, token, targetBotId: other }),
  ])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.equal(f.read().intake!.tickets.length, 1)
  assert.equal(f.read().teams.flatMap((t) => t.missions ?? []).length, 1)
  const winner = f.read().intake!.tickets[0]!.botId
  const retry = await f.inbox.accept({
    ...f.request,
    token: winner === other ? token : f.token,
    targetBotId: winner,
  })
  assert.equal(retry.state, 'duplicate')
})
test('topic-specific grants take precedence while unambiguous historical receipts remain stable', async () => {
  const f = fixture()
  const original = await f.inbox.accept(f.request)
  let other = ''
  await f.change((s) => {
    other = applyCommand(s, f.c, { action: 'team', workspace: 'w', sid: 'other', title: 'Support' })!
  })
  const token = (await f.owner({ action: 'connect', botId: other, ...actor, thread: f.source.thread })).id!
  const second = { ...f.request, messageId: 'e2', replyRef: 'reply2' }
  await assert.rejects(f.inbox.accept(second), /点名/)
  const received = await f.inbox.accept({ ...second, token })
  assert.equal((await f.inbox.accept(f.request)).ticketId, original.ticketId)
  await assert.rejects(f.inbox.getStatus({ ...f.source, ref: received.code }))
  await f.inbox.append({ ...f.source, ref: original.code, messageId: 'e3', fromBot: false, text: '再查' })
  await f.inbox.accept({ ...second, thread: 'th-B' })
  assert.deepEqual(
    f.read().intake!.tickets.map((t) => t.botId),
    [f.botId, other, f.botId],
  )
})
