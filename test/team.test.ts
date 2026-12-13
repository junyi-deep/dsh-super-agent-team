import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { Engine, recover } from '../src/host/engine.ts'
import { applyCommand, findTeam, next, refresh } from '../src/host/board.ts'
import { fresh, command, state, type Catalog, type Command, type State } from '../src/shared/schema.ts'
import { excerpt, readTurn, route, type Host, type Output } from '../src/host/runtime.ts'

function fixture() {
  const s = fresh()
  const c: Catalog = {
    workspaces: ['front', 'back'].map((id) => ({ id, path: '/' + id, title: id })),
    sessions: ['a', 'b', 'c'].map((id, i) => ({
      id,
      title: id,
      wid: i === 2 ? 'back' : 'front',
      provider: 'acp-codex',
      model: 'm',
      archived: false,
      child: false,
      pending: 0,
      running: false,
    })),
    providers: [],
  }
  const team = applyCommand(s, c, { action: 'team', workspace: 'front', sid: 'a', title: 'demo' })
  const act = (q: Command, actor?: string) => applyCommand(s, c, command.parse({ team, ...q }), actor)
  for (const sid of ['b', 'c']) act({ action: 'member', sid, level: 'work' })
  const task = (sid: string, q: Partial<Command> = {}) =>
    act({ action: 'task', sid, title: sid, flag: true, ...q })
  const t = findTeam(s, team)
  const calls: { sid: string; body: string; finish: (out: Output) => void; stopped: boolean }[] = []
  const host: Host = {
    catalog: async () => c,
    models: async () => [],
    children: async () => [],
    history: async () => '',
    create: async () => {
      throw Error('unexpected spawn')
    },
    send: async (sid, body, _from, _p, valid) => {
      if (!valid()) return
      const { promise, resolve } = Promise.withResolvers<Output>()
      const call = { sid, body, finish: resolve, stopped: false }
      calls.push(call)
      return {
        finished: promise,
        stop() {
          call.stopped = true
          return true
        },
      }
    },
  }
  let disk: State = s
  const e = new Engine(host, s, async (draft) => {
    disk = structuredClone(draft)
  })
  const done = async (i = 0, proof = '') => {
    calls[i]!.finish({ status: 'completed', text: 'result', proof, tokens: 17 })
    await flush()
  }
  return { s, t, c, team, host, e, act, task, done, calls, disk: () => disk }
}

test('collaboration waits for an owner and a matching plan revision', () => {
  const { s, act } = fixture()
  act({ action: 'task', sid: 'b', title: 'task' }, 'a')
  assert.equal(next(s, new Set()), undefined)
  assert.throws(() => act({ action: 'plan', revision: 33 }))
  assert.throws(() => act({ action: 'plan', revision: 0 }, 'a'))
  act({ action: 'plan', revision: 0 })
  assert.equal(next(s, new Set())?.member.sid, 'b')
})
test('claims across workspaces are explicit and read-only references cannot be woken', () => {
  const { act, task, c } = fixture()
  act({ action: 'member', sid: 'c', level: 'read' })
  assert.throws(() => task('c'))
  assert.throws(() => act({ action: 'message', sid: 'c', text: 'hey' }))
  assert.throws(() => act({ action: 'member', sid: 'c', level: 'manage' }, 'b'))
  c.sessions[1]!.wid = 'back'
  assert.throws(() => task('b'))
})
test('cycle rejection is atomic and missing references cannot be saved', async () => {
  const { task, e, team } = fixture()
  const first = task('b'),
    second = task('a', { deps: [first] })
  await assert.rejects(e.command({ action: 'assign', task: first, team, deps: [second] }))
  await assert.rejects(e.command({ action: 'assign', task: first, team, deps: ['missing'] }))
  assert.deepEqual((await e.snapshot()).data.teams[0]?.tasks[0]?.deps, [])
})
test('relative directory conflicts are serialized, distinct workspaces can overlap', () => {
  const { s, t, task } = fixture()
  task('a', { files: ['./src/'] })
  t.tasks[0]!.phase = 'running'
  task('b', { files: ['src/api/foo.ts'] })
  task('c', { files: ['src/api/foo.ts'] })
  assert.equal(next(s, new Set())?.member.sid, 'c')
  assert.equal(next(s, new Set(['c'])), undefined)
})
test('queues respect priority, manual pause, team and global capacity', () => {
  const { s, t, task, act } = fixture()
  task('a')
  task('b', { priority: 3 })
  assert.equal(next(s, new Set())?.member.sid, 'b')
  act({ action: 'queue', sid: 'b', flag: true })
  assert.equal(next(s, new Set())?.member.sid, 'a')
  act({ action: 'queue', sid: 'b', flag: false })
  t.tasks[0]!.phase = 'running'
  t.limits.parallel = 1
  assert.equal(next(s, new Set()), undefined)
  t.limits.parallel = 3
  s.limits.parallel = 1
  assert.equal(next(s, new Set()), undefined)
})
test('shared session has a single lease, stopping another team cannot cancel it', async (t) => {
  const { s, c, task, e, calls, done, team } = fixture()
  t.after(() => e.close())
  task('b')
  const other = applyCommand(s, c, { action: 'team', workspace: 'front', title: 'second', sid: 'b' })
  applyCommand(s, c, { action: 'task', title: 'second', team: other, sid: 'b', flag: true })
  await Promise.all([e.tick(), e.tick()])
  assert.equal(calls.length, 1)
  await e.command({ action: 'stop', team: other })
  assert.equal(calls[0]!.stopped, false)
  await e.command({ action: 'stop', team })
  assert.equal(calls[0]!.stopped, true)
  await done()
  assert.equal((await e.snapshot()).data.teams[0]?.tasks[0]?.phase, 'cancelled')
})
test('busy sessions and pending approval have priority over dispatch', async (t) => {
  const { e, c, task, calls } = fixture()
  t.after(() => e.close())
  task('b')
  c.sessions[1]!.running = true
  await e.tick()
  c.sessions[1]!.running = false
  c.sessions[1]!.pending = 1
  await e.tick()
  assert.equal(calls.length, 0)
  c.sessions[1]!.pending = 0
  await e.tick()
  assert.equal(calls.length, 1)
  c.sessions[1]!.pending = 1
  await e.tick()
  assert.equal((await e.snapshot()).data.teams[0]?.tasks[0]?.phase, 'waiting')
})
test('human review gates dependent work and passes the result to its next owner', async (t) => {
  const { e, task, team, done, calls, disk, act } = fixture()
  t.after(() => e.close())
  act({ action: 'mode', mode: 'manual' })
  const first = task('b', { review: 'human' })
  task('c', { deps: [first] })
  await e.tick()
  await done()
  await e.tick()
  assert.equal(calls.length, 1)
  assert.equal(disk().teams[0]?.tasks[0]?.phase, 'review')
  await assert.rejects(e.command({ action: 'approve', team, task: first }, 'a'))
  await e.command({ action: 'approve', team, task: first })
  await e.tick()
  assert.match(calls[1]!.body, /result/)
})
test('agent review requires the designated independent reviewer', async (t) => {
  const { e, task, done, team } = fixture()
  t.after(() => e.close())
  const id = task('b', { review: 'agent', reviewer: 'c' })
  await e.tick()
  await done()
  await assert.rejects(e.command({ action: 'approve', team, task: id }, 'b'))
  await e.command({ action: 'approve', team, task: id }, 'c')
  assert.equal((await e.snapshot()).data.teams[0]?.tasks[0]?.phase, 'done')
})
test('a model cannot self-certify a check through its report', async (t) => {
  const { task, e, done, team } = fixture()
  t.after(() => e.close())
  const id = task('b', { review: 'check', proof: 'passed' })
  await e.tick()
  await e.command({ action: 'report', team, task: id, text: 'yes', proof: 'passed' }, 'b')
  await done()
  assert.equal((await e.snapshot()).data.teams[0]?.tasks[0]?.phase, 'review')
})
test('actual tool output and usage settle a check, token cap stops later work', async (t) => {
  const { task, e, done, disk, calls, t: team } = fixture()
  t.after(() => e.close())
  team.limits.tokens = 10
  task('b', { review: 'check', proof: 'passed' })
  task('b')
  await e.tick()
  await done(0, 'passed')
  await e.tick()
  assert.equal(disk().teams[0]?.tasks[0]?.phase, 'done')
  assert.equal(calls.length, 1)
})
test('wait wakes exactly once on timeout and on failure', () => {
  const { s, t, act, task } = fixture()
  const id = task('b')
  act({ action: 'wait', sid: 'a', deps: [id] })
  refresh(s, Number.MAX_SAFE_INTEGER)
  refresh(s)
  assert.equal(s.jobs.length, 1)
  act({ action: 'wait', sid: 'a', deps: [id] })
  t.tasks[0]!.phase = 'failed'
  refresh(s)
  assert.equal(s.jobs.length, 2)
})
test('silent posts, broadcast permissions, duplicate suppression and hop cutoff', () => {
  const { s, t, act, c, team } = fixture()
  act({ action: 'message', text: 'silent' })
  assert.equal(s.jobs.length, 0)
  assert.throws(() => act({ action: 'message', text: 'no', sid: '*' }, 'b'))
  for (let i = 0; i < 2; i++) act({ action: 'message', text: 'ask', sid: 'b' })
  assert.equal(s.jobs.length, 1)
  assert.throws(() => applyCommand(s, c, { action: 'message', team, text: 'no', sid: 'b' }, 'a', t.limits.hops))
})
test('after crash unknown work is not replayed, verified receipts can close it', async (t) => {
  const { s, t: team, task, e, calls, host } = fixture()
  t.after(() => e.close())
  task('b')
  team.tasks[0]!.phase = 'running'
  team.tasks[0]!.run = 'lease'
  const copy = state.parse(s)
  recover(copy)
  assert.equal(copy.teams[0]?.tasks[0]?.phase, 'unknown')
  assert.equal(next(copy, new Set()), undefined)
  host.receipt = async () => ({ status: 'completed', text: 'ok', tokens: 1, proof: '' })
  await e.start()
  assert.equal((await e.snapshot()).data.teams[0]?.tasks[0]?.phase, 'done')
  assert.equal(calls.length, 0)
})
test('storage failure prevents dispatch', async (t) => {
  const { s, host, task, calls } = fixture()
  task('b')
  const e = new Engine(host, s, async () => {
    throw Error('disk')
  })
  t.after(() => e.close())
  await assert.rejects(e.tick())
  assert.equal(calls.length, 0)
})
test('templates retain roles without copying workspace identities or history', () => {
  const { act, t, s, c } = fixture()
  act({ action: 'remove', sid: 'c' })
  act({ action: 'template' })
  const template = s.templates[0]!
  assert.ok(!('sid' in template.roles[0]!))
  const id = applyCommand(s, c, {
    action: 'team',
    title: 'copy',
    workspace: 'front',
    template: template.id,
    deps: ['b', 'a'],
  })
  assert.equal(findTeam(s, id).leader, 'b')
  assert.equal(t.leader, 'a')
})
test('archived or native child sessions cannot be recruited', () => {
  const { act, c } = fixture()
  c.sessions[1]!.child = true
  assert.throws(() => act({ action: 'member', sid: 'b' }))
  c.sessions[2]!.archived = true
  assert.throws(() => act({ action: 'member', sid: 'c' }))
})
test('handoff excerpt is limited and native providers share one DSH route', () => {
  assert.ok(excerpt(Array.from({ length: 20 }, () => ({ role: 'user', text: 'a'.repeat(4000) }))).length < 7000)
  assert.equal(route('deepseek-official'), 'dsh')
  assert.notEqual(route('acp-claude'), route('acp-codex'))
})
test('readTurn never takes the next turn or an unmatched receipt', () => {
  const events = [
    { type: 'user/message', data: { id: 'mine' } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'fine' }] } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'other' }] } } },
  ] as unknown as Parameters<typeof readTurn>[0]
  assert.equal(readTurn(events, 'mine').text, 'fine')
  assert.equal(readTurn(events, 'other').status, 'unknown')
})
import { importPlan } from '../src/host/planning.ts'
test('MCP-free leader proposals accept only ordered references and stage tasks for approval', () => {
  const { s, t } = fixture()
  const rows = [
    { sid: 'b', title: 'test', text: 'test' },
    { sid: 'c', title: 'review', text: 'review', after: [0] },
  ]
  importPlan(s, t, 'a', JSON.stringify({ tasks: rows }))
  assert.equal(t.tasks[0]?.approved, false)
  assert.deepEqual(t.tasks[1]?.deps, [t.tasks[0]?.id])
  assert.equal(t.tasks[1]?.phase, 'blocked')
})
test('a bad planning reply cannot inject commands or partially apply', () => {
  const { s, t } = fixture()
  const row = { sid: 'b', title: 'test', text: 'qa' }
  for (const bad of [
    { ...row, action: 'stop' },
    { ...row, sid: 'x' },
    { ...row, after: [1] },
  ]) {
    assert.throws(() => importPlan(s, t, 'a', JSON.stringify({ tasks: [row, bad] })))
    assert.equal(t.tasks.length, 0)
  }
})
test('a rejected native approval cannot become a successful task even if the turn completed', () => {
  for (const [outcome, status] of [
    ['rejected', 'failed'],
    ['cancelled', 'cancelled'],
    ['unavailable', 'failed'],
    ['allowed-once', 'completed'],
  ]) {
    const events = [
      { type: 'user/message', data: { id: 'm' } },
      { type: 'approval/decided', data: { outcome } },
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
    ] as unknown as Parameters<typeof readTurn>[0]
    assert.equal(readTurn(events, 'm').status, status)
  }
})
test('a cross-workspace reference defaults to read-only even when the client omits level', () => {
  const { act, t } = fixture()
  act({ action: 'remove', sid: 'c' })
  act({ action: 'member', sid: 'c' })
  assert.equal(t.members.at(-1)?.level, 'read')
})
test('deferred waits preserve the wake limit across subsequent turns', () => {
  const { s, c, team, t, task } = fixture()
  const id = task('b')
  t.tasks[0]!.phase = 'done'
  const q: Command = { action: 'wait', team, deps: [id] }
  applyCommand(s, c, q, 'a', t.limits.hops - 1)
  assert.equal(s.jobs.at(-1)?.hop, t.limits.hops)
  assert.throws(() => applyCommand(s, c, q, 'a', t.limits.hops))
})
