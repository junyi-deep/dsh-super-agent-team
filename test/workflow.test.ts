import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { applyCommand, findTeam, next } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import { readTurn, type Host } from '../src/host/runtime.ts'
import {
  changeWorkflow,
  pauseQuota,
  quotaUntil,
  runWorkflow,
  tickWorkflows,
  workflowDue,
} from '../src/host/workflow.ts'
import { fresh, state, sessionPaused, type Catalog, type State } from '../src/shared/schema.ts'
import { workflowRequest, workflowResult, type WorkflowDefinition } from '../src/shared/workflow.ts'

const now = Date.now()
function fixture() {
  const s = fresh()
  const c: Catalog = {
    sessions: ['a', 'b'].map((id) => ({
      id,
      wid: id,
      title: id,
      provider: 'acp-claude',
      model: 'test',
      pending: 0,
      running: false,
      child: false,
      archived: false,
    })),
    workspaces: ['a', 'b'].map((id) => ({ id, title: id, path: '/' + id })),
    providers: [],
  }
  const team = applyCommand(s, c, { action: 'team', workspace: 'a', sid: 'a', title: 'demo' })
  applyCommand(s, c, { action: 'member', team, sid: 'b', level: 'work' })
  const t = () => findTeam(s, team)
  const create = (trigger: WorkflowDefinition['trigger'], approvalMinutes = 0) => {
    const definition: WorkflowDefinition = {
      team,
      name: 'daily check',
      trigger,
      approvalMinutes,
      steps: [
        { sid: 'a', text: 'check API', review: 'human' },
        { sid: 'b', text: 'review', review: 'self' },
      ],
    }
    const id = changeWorkflow(s, c, { action: 'create', definition, revision: 0 }, now).id!
    return s.workflows!.flows.find((f) => f.id === id)!
  }
  return { s, c, t, team, create }
}

test('workflow plans keep the team approval policy, forward results and share one mission', () => {
  const { s, c, t, team, create } = fixture()
  const f = create({ kind: 'timer', at: now, interval: 0 })
  assert.equal(workflowDue(s, now - 1), false)
  tickWorkflows(s, c, now)
  tickWorkflows(s, c, now)
  const [first, last] = t().tasks
  assert.equal(t().tasks.length, 2)
  assert.equal(first?.mission, last?.mission)
  assert.deepEqual(last?.deps, [first?.id])
  assert.equal(first?.review, 'human')
  assert.equal(next(s, new Set()), undefined)
  applyCommand(s, c, { action: 'approve', team, task: first!.id })
  assert.equal(next(s, new Set())?.member.sid, 'a')
  first!.phase = 'review'
  applyCommand(s, c, { action: 'approve', team, task: first!.id })
  assert.equal(last!.phase, 'ready')
  assert.equal(last!.approved, false)
  last!.phase = 'done'
  tickWorkflows(s, c, now)
  assert.equal(f.phase, 'done')
  assert.equal(workflowDue(s, now + 999999), false)
  assert.equal(state.parse(s).workflows?.flows.length, 1)
})

test('an off/on approval cycle invalidates the automatic grant before a timer fires', () => {
  const { s, c, t, team, create } = fixture()
  t().autoApprovePlans = true
  create({ kind: 'timer', at: now, interval: 0 })
  for (const flag of [false, true])
    applyCommand(s, c, { action: 'autoApprovePlans', team, flag, revision: 0 })
  tickWorkflows(s, c, now)
  assert.ok(t().tasks.every((a) => !a.approved))
})

test('missed intervals coalesce; overlapping or paused work does not queue another run', () => {
  const { s, c, t, create } = fixture()
  const f = create({ kind: 'timer', at: now - 60 * 60000, interval: 10 })
  t().paused = true
  assert.equal(workflowDue(s, now), false)
  t().paused = false
  tickWorkflows(s, c, now)
  assert.equal(workflowDue(s, now + 70 * 60000), false)
  t().tasks.forEach((a) => (a.phase = 'done'))
  tickWorkflows(s, c, now + 70 * 60000)
  assert.equal(f.phase, 'armed')
  assert.equal(workflowDue(s, now + 79 * 60000), false)
  const op = (op: 'pause' | 'resume' | 'delete') =>
    changeWorkflow(s, c, { action: 'control', id: f.id, op, revision: 0 })
  op('pause')
  tickWorkflows(s, c, now + 80 * 60000)
  assert.equal(f.history.length, 1)
  op('resume')
  tickWorkflows(s, c, now + 80 * 60000)
  assert.equal(f.history.length, 2)
  op('delete')
  assert.equal(t().tasks.length, 4)
  assert.equal(s.workflows?.flows.length, 0)
})

test('a changed final assignee blocks the entire chain without partial dispatch', () => {
  for (const change of ['read', 'archived', 'moved', 'provider']) {
    const { s, c, t, create } = fixture()
    const f = create({ kind: 'timer', at: now, interval: 0 })
    t().autoApprovePlans = true
    const row = c.sessions[1]!
    if (change === 'read') t().members[1]!.level = 'read'
    if (change === 'archived') row.archived = true
    if (change === 'moved') row.wid = 'a'
    if (change === 'provider') row.provider = 'acp-pi'
    tickWorkflows(s, c, now)
    assert.equal(f.phase, 'blocked')
    assert.equal(t().tasks.length, 0)
    assert.equal(t().missions?.length ?? 0, 0)
  }
})

test('the human approval deadline holds the mission and can never grant approval', () => {
  const { s, c, t, team, create } = fixture()
  const f = create({ kind: 'timer', at: now, interval: 0 }, 5)
  tickWorkflows(s, c, now)
  assert.equal(workflowDue(s, now + 299999), false)
  tickWorkflows(s, c, now + 300000)
  assert.ok(t().missions![0]!.hold)
  assert.equal(t().tasks[0]!.approved, false)
  applyCommand(s, c, { action: 'approve', team, task: t().tasks[0]!.id })
  assert.equal(next(s, new Set()), undefined)
  applyCommand(s, c, { action: 'confirmScope', team, mission: f.history[0]!.mission, revision: 0 })
  assert.equal(next(s, new Set())?.member.sid, 'a')
})

test('only new exact owner messages can trigger and no message body becomes a task instruction', () => {
  const { s, c, t, team, create } = fixture()
  const message = (text: string, actor = 'user') =>
    applyCommand(s, c, { action: 'message', team, text }, actor)
  message('ready')
  const f = create({ kind: 'message', match: 'ready' })
  message('ready', 'a')
  message('ready now')
  assert.equal(workflowDue(s, now), false)
  message('ready')
  tickWorkflows(s, c, now)
  assert.equal(f.phase, 'active')
  assert.equal(t().tasks[0]!.description, 'check API')
  t().tasks.forEach((a) => (a.phase = 'done'))
  tickWorkflows(s, c, now)
  assert.equal(workflowDue(s, now), false)
})

test('task failure can trigger a one-shot follow-up; uncertain work never replays automatically', () => {
  const { s, c, t, team, create } = fixture()
  const task = applyCommand(s, c, { action: 'task', team, sid: 'a', title: 'run' })
  const f = create({ kind: 'task', task, phase: 'failed' })
  assert.equal(workflowDue(s, now), false)
  t().tasks[0]!.phase = 'failed'
  tickWorkflows(s, c, now)
  t().tasks[1]!.phase = 'unknown'
  tickWorkflows(s, c, now)
  assert.equal(f.phase, 'blocked')
  assert.throws(
    () => changeWorkflow(s, c, { action: 'control', op: 'resume', id: f.id, revision: 0 }),
    /核对/,
  )
  assert.equal(workflowDue(s, now + 900000), false)
  assert.equal(t().tasks.length, 3)
})

test('grouping preserves workspace grants and automatic wake never overrides a separate pause', () => {
  const { s, c, team } = fixture()
  for (const sid of ['a', 'b']) changeWorkflow(s, c, { action: 'group', revision: 0, sid, name: 'release' })
  assert.deepEqual(
    s.workflows?.groups.map((g) => g.sid),
    ['a', 'b'],
  )
  assert.equal(c.sessions[1]!.wid, 'b')
  applyCommand(s, c, { action: 'task', team, sid: 'b', title: 'inspect', flag: true })
  assert.equal(next(s, new Set())?.member.sid, 'b')
  changeWorkflow(s, c, { action: 'snooze', revision: 0, sid: 'b', until: now + 60000 }, now)
  assert.equal(next(s, new Set()), undefined)
  pauseQuota(s, 'b', now + 120000, now)
  tickWorkflows(s, c, now + 60000)
  assert.equal(sessionPaused(s, 'b'), true)
  applyCommand(s, c, { action: 'queue', sid: 'b', flag: true })
  tickWorkflows(s, c, now + 120000)
  assert.equal(s.workflows?.holds.length, 0)
  assert.equal(next(s, new Set()), undefined)
  applyCommand(s, c, { action: 'queue', sid: 'b', flag: false })
  assert.equal(next(s, new Set())?.member.sid, 'b')
  assert.throws(() => changeWorkflow(s, c, { action: 'wake', sid: 'b', revision: 12 }))
})

test('read structured quota facts only; unknown reset times require an owner wake', () => {
  const { s, c } = fixture()
  assert.equal(quotaUntil({ code: 'UNKNOWN' }, now), undefined)
  assert.equal(quotaUntil({ code: 'RATE_LIMIT' }, now), 0)
  const events = [
    { type: 'user/message', data: { id: 'm' } },
    {
      type: 'turn/end',
      time: now,
      data: {
        reason: { kind: 'error', error: { status: 429, code: 'UNKNOWN', providerRetryAfterMs: 60000 } },
      },
    },
  ] as unknown as SessionEvent[]
  assert.equal(readTurn(events, 'm').quotaUntil, now + 60000)
  pauseQuota(s, 'b', 0, now)
  tickWorkflows(s, c, now + 86400000)
  assert.equal(sessionPaused(s, 'b'), true)
  changeWorkflow(s, c, { action: 'wake', sid: 'b', revision: 0 })
  assert.equal(sessionPaused(s, 'b'), false)
})

function mockHost(c: Catalog): Host {
  return {
    catalog: async () => c,
    models: async () => [],
    children: async () => [],
    history: async () => '',
    create: async () => '',
    send: async () => {
      throw Error('unexpected dispatch')
    },
  }
}

test('a lost event acknowledgment and restart cannot duplicate a persisted API trigger', async () => {
  const { s, c, create } = fixture()
  const f = create({ kind: 'manual' })
  const ctx = {} as Context
  let disk: State = s
  const persist = async (draft: State) => {
    disk = state.parse(draft)
  }
  const first = new Engine(mockHost(c), disk, persist)
  const signal = { action: 'signal' as const, id: f.id, sequence: 21 }
  const [a, b] = await Promise.all([runWorkflow(ctx, first, signal), runWorkflow(ctx, first, signal)])
  assert.ok(a.ok && b.ok)
  assert.equal(disk.teams[0]!.tasks.length, 2)
  await first.close()
  const resumed = new Engine(mockHost(c), disk, persist)
  await resumed.start()
  assert.ok((await runWorkflow(ctx, resumed, signal)).ok)
  assert.equal(disk.teams[0]!.tasks.length, 2)
  assert.equal((await runWorkflow(ctx, resumed, { ...signal, sequence: 22 })).ok, false)
  await resumed.close()
})

test('failed storage leaves the original trigger armed, with no partial work on disk', async () => {
  const { s, c, create } = fixture()
  create({ kind: 'timer', at: now, interval: 0 })
  let fail = true
  const engine = new Engine(mockHost(c), s, async () => {
    if (fail) throw Error('storage')
  })
  await assert.rejects(engine.tick(), /storage/)
  assert.equal((await engine.snapshot()).data.teams[0]!.tasks.length, 0)
  fail = false
  await engine.tick()
  await engine.tick()
  assert.equal((await engine.snapshot()).data.teams[0]!.tasks.length, 2)
  await engine.close()
})

test('native queue rejects stale edits, non-user context, attachments and unsupported steering', async () => {
  const { s, c } = fixture()
  const engine = new Engine(mockHost(c), s, async () => {})
  const message = { id: 'm', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }
  const agent = {
    status: 'running',
    session: { header: {} },
    inbox: {
      nextTurn: [message, { ...message, id: 'file', content: [{ type: 'image' }] }],
      nextStep: [
        { ...message, id: 'context', source: { kind: 'system' } },
        { ...message, id: 'steered' },
      ],
    },
  }
  const calls: unknown[] = []
  const ctx = {
    workspaceRegistry: { list: () => [{ sessionIds: ['a'] }], archivedSessionIds: [] },
    agents: { get: () => agent },
    sessionController: {
      updateQueue: async (q: unknown) => {
        calls.push(q)
        return { accepted: true }
      },
    },
  } as unknown as Context
  const queue = workflowResult.parse(await runWorkflow(ctx, engine, { action: 'queue', sid: 'a' })).queue!
  assert.deepEqual(
    queue.map((i) => i.id),
    ['m', 'file', 'steered'],
  )
  assert.equal(queue[1]?.editable, false)
  const action = (i: number, mode: 'edit' | 'steer' | 'remove') =>
    runWorkflow(
      ctx,
      engine,
      workflowRequest.parse({
        action: mode,
        sid: 'a',
        item: queue[i]!.id,
        version: queue[i]!.version,
        ...(mode === 'edit' ? { text: 'updated' } : {}),
      }),
    )
  assert.equal((await action(1, 'edit')).ok, false)
  assert.equal((await action(2, 'steer')).ok, false)
  assert.ok((await action(0, 'edit')).ok)
  assert.ok((await action(0, 'steer')).ok)
  assert.ok((await action(0, 'remove')).ok)
  message.content[0]!.text = 'changed'
  assert.equal((await action(0, 'edit')).ok, false)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls[0], {
    sessionId: 'a',
    itemId: 'm',
    action: { kind: 'edit', content: [{ type: 'text', text: 'updated' }] },
  })
  await engine.close()
})

test('manual provider failures can pause future dispatch without interpreting user text or changing explicit pauses', async () => {
  const { s, c } = fixture()
  const engine = new Engine(mockHost(c), s, async () => {})
  await engine.observeQuota('a', { code: 'UNKNOWN' }, Date.now())
  assert.equal((await engine.snapshot()).data.workflows, undefined)
  await engine.observeQuota('a', { code: 'RATE_LIMIT', providerRetryAfterMs: 50000 }, Date.now())
  const paused = (await engine.snapshot()).data
  assert.ok(sessionPaused(paused, 'a'))
  assert.ok(!sessionPaused(paused, 'b'))
  assert.deepEqual(paused.paused, [])
  await engine.close()
})

test('a fault in a later workflow leaves earlier independent launches intact', () => {
  const { s, c, t, create } = fixture()
  const one = create({ kind: 'timer', at: now, interval: 0 })
  one.steps.splice(1)
  const two = create({ kind: 'timer', at: now, interval: 0 })
  c.sessions[1]!.archived = true
  tickWorkflows(s, c, now)
  assert.equal(one.phase, 'active')
  assert.equal(two.phase, 'blocked')
  assert.equal(t().tasks.length, 1)
  assert.equal(t().missions?.length, 1)
})

test('the queue codec preserves indentation and rejects blank replacements', () => {
  const request = { action: 'edit', sid: 'a', item: 'm', version: 'v', text: '  code\n' }
  assert.deepEqual(workflowRequest.parse(request), request)
  assert.equal(workflowRequest.safeParse({ ...request, text: '   ' }).success, false)
})

test('the real Engine runs an authorized workflow in sequence and passes the prior result to the other workspace', async () => {
  const { s, c, t, create } = fixture()
  t().mode = 'auto'
  const f = create({ kind: 'timer', at: now, interval: 0 })
  f.steps[0]!.review = 'self'
  const host = mockHost(c)
  const sends: { sid: string; body: string }[] = []
  host.send = async (sid, body, _sender, _provider, valid) => {
    assert.ok(valid())
    sends.push({ sid, body })
    return {
      stop: () => false,
      finished: Promise.resolve({ status: 'completed', text: 'result-' + sid, proof: '', tokens: 1 }),
    }
  }
  const engine = new Engine(host, s, async () => {})
  await engine.start()
  for (let n = 0; n < 4; n++) {
    await engine.tick()
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  const tasks = sends.filter((row) => row.body.includes('直接回复即交付'))
  assert.deepEqual(
    tasks.map((row) => row.sid),
    ['a', 'b'],
  )
  assert.match(tasks[1]!.body, /result-a/)
  const board = (await engine.snapshot()).data
  assert.equal(board.workflows!.flows[0]!.phase, 'done')
  assert.equal(board.teams[0]!.tasks.length, 2)
  await engine.close()
})

test('on restart an unverified in-flight task remains blocked even when automatic approvals are enabled', async () => {
  const { s, c, t, create } = fixture()
  t().mode = 'auto'
  create({ kind: 'timer', at: now, interval: 1 })
  tickWorkflows(s, c, now)
  Object.assign(t().tasks[0]!, { phase: 'running', attempt: 1, run: 'in-flight' })
  const engine = new Engine(mockHost(c), state.parse(s), async () => {})
  await engine.start()
  await engine.tick()
  const board = (await engine.snapshot()).data
  assert.equal(board.teams[0]!.tasks[0]!.phase, 'unknown')
  assert.equal(board.workflows!.flows[0]!.phase, 'blocked')
  assert.equal(workflowDue(board, now + 86400000), false)
  await engine.close()
})
