import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { projectDesk } from '../src/host/desk.ts'
import { Engine, recover } from '../src/host/engine.ts'
import { applyCommand, findTeam, next, refresh } from '../src/host/board.ts'
import {
  autoApproves,
  fresh,
  command,
  state,
  type Catalog,
  type Command,
  type State,
} from '../src/shared/schema.ts'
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
test('only a current owner decision changes plan approval, and changing modes restores the default', () => {
  const { act, t, s } = fixture()
  const set = { action: 'autoApprovePlans', flag: true, revision: 0 } as const
  assert.equal(autoApproves(t), false)
  assert.throws(() => act(set, 'a'), /所有者/)
  assert.throws(() => act({ ...set, revision: 1 }), /刷新/)
  assert.throws(() => act({ ...set, revision: undefined }))
  assert.throws(() => act({ ...set, flag: undefined }))
  act({ action: 'pause', flag: true })
  act(set)
  assert.equal(autoApproves(state.parse(s).teams[0]!), true)
  assert.equal(t.paused, true)
  assert.equal(t.mode, 'plan')
  act({ action: 'mode', mode: 'auto' })
  assert.equal(t.autoApprovePlans, undefined)
  assert.equal(autoApproves(t), true)
  act({ ...set, flag: false })
  assert.equal(autoApproves(state.parse(s).teams[0]!), false)
  act({ action: 'mode', mode: 'manual' })
  assert.throws(() => act(set), /手动/)
  assert.equal(autoApproves({ ...t, autoApprovePlans: true }), false)
  act({ action: 'mode', mode: 'plan' })
  assert.equal(autoApproves(t), false)
})
test('plan approval applies to new work and reassignment without granting spawn or approving old drafts', async (t) => {
  const { act, e, team, t: group } = fixture()
  t.after(() => e.close())
  const draft = { action: 'task', sid: 'b', title: 'work', review: 'human' } as const
  const old = act(draft, 'a')
  act({ action: 'autoApprovePlans', flag: true, revision: 0 })
  act(draft, 'a')
  assert.deepEqual(
    group.tasks.map((a) => a.approved),
    [false, true],
  )
  assert.equal(group.tasks[1]?.review, 'human')
  await assert.rejects(
    e.command({ action: 'spawn', team, provider: 'acp-codex', model: 'm', title: 'new' }, 'a'),
    /自主/,
  )
  act({ action: 'assign', task: old, sid: 'b' }, 'a')
  assert.equal(group.tasks[0]!.approved, false)
  act({ action: 'assign', task: old, sid: 'c' }, 'a')
  assert.equal(group.tasks[0]!.approved, true)
  act({ action: 'autoApprovePlans', flag: false, revision: 0 })
  assert.equal(group.tasks[0]!.approved, true)
  act({ action: 'assign', task: old, sid: 'b' }, 'a')
  assert.equal(group.tasks[0]!.approved, false)
})
test('a proposed plan needs automatic approval at both request and import time', async (t) => {
  for (const [initial, final] of [
    [false, true],
    [true, false],
    [true, true],
    [false, false],
  ]) {
    const { e, team, act, disk, calls } = fixture()
    t.after(() => e.close())
    act({ action: 'rename', text: 'demo' })
    act({ action: 'autoApprovePlans', flag: initial, revision: 0 })
    await e.command({ action: 'propose', team })
    await e.tick()
    await e.command({ action: 'autoApprovePlans', team, flag: final, revision: disk().revision })
    calls[0]!.finish({
      status: 'completed',
      text: JSON.stringify({ tasks: [{ title: 'work', text: 'test', sid: 'b' }] }),
      tokens: 1,
      proof: '',
    })
    await flush()
    const draft = disk().teams[0]!.tasks[0]!
    assert.equal(draft.approved, initial && final)
    assert.equal(draft.review, 'human')
  }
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
test('deletion withdraws unsent work but cannot race a native turn still shutting down', async (t) => {
  const { e, task, team, done, calls, disk } = fixture()
  t.after(() => e.close())
  task('b', { title: 'withdraw' })
  const second = task('b', { title: 'dispatch' })
  const [queued, next] = disk().teams[0]!.tasks
  const remove = (mission: string) =>
    e.command({ action: 'deleteMission', team, mission, revision: disk().revision })
  await remove(queued!.mission!)
  await e.tick()
  assert.equal(calls.length, 1)
  assert.match(calls[0]!.body, /dispatch/)
  assert.doesNotMatch(calls[0]!.body, /withdraw/)
  await e.command({ action: 'interrupt', team, task: second })
  assert.equal(disk().teams[0]!.tasks[0]!.phase, 'cancelled')
  await assert.rejects(remove(next!.mission!), /执行回合/)
  await assert.rejects(
    e.command({
      action: 'archiveMission',
      team,
      mission: next!.mission,
      flag: true,
      revision: disk().revision,
    }),
    /执行回合/,
  )
  await done()
  await remove(next!.mission!)
  await e.tick()
  assert.equal(calls.length, 1)
  assert.deepEqual(disk().teams[0]!.tasks, [])
  assert.deepEqual(disk().jobs, [])
})
test('a cross-mission wait protects both tasks until delivery and keeps only surviving references', () => {
  const { s, t, task, act } = fixture()
  const first = task('b')
  const other = task('c')
  act({ action: 'wait', sid: 'a', deps: [first, other] })
  const remove = () => act({ action: 'deleteMission', mission: t.tasks[0]!.mission, revision: 0 })
  assert.throws(remove, /跨主任务/)
  for (const step of t.tasks) step.phase = 'done'
  refresh(s)
  assert.throws(remove, /跨主任务/)
  s.jobs[0]!.phase = 'received'
  remove()
  assert.deepEqual(s.jobs[0]!.refs, [other])
  assert.deepEqual(
    t.tasks.map((a) => a.id),
    [other],
  )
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
test('repeated agent rejections stop at the retry budget until the owner confirms another attempt', async (t) => {
  const { e, team, act, task, done, calls, disk, s } = fixture()
  t.after(() => e.close())
  act({ action: 'mode', mode: 'auto' })
  act({ action: 'limits', limits: { ...s.limits, retries: 3 } })
  s.limits.retries = 1
  const id = task('b', { review: 'agent', reviewer: 'c' })
  task('a', { deps: [id] })
  for (let i = 0; i < 2; i++) {
    await e.tick()
    assert.equal(calls[2 * i]!.sid, 'b')
    await done(2 * i, 'proof ' + i)
    await e.tick()
    assert.equal(calls[2 * i + 1]!.sid, 'c')
    await e.command({ action: 'reject', team, task: id, text: 'fix ' + i }, 'c')
    await done(2 * i + 1)
  }
  await e.tick()
  const [rejected, dependent] = disk().teams[0]!.tasks
  assert.equal(rejected!.phase, 'failed')
  assert.match(rejected!.note, /重试上限/)
  assert.equal(rejected!.history?.at(-1)?.proof, 'proof 1')
  assert.equal(rejected!.history?.at(-1)?.note, 'fix 1')
  assert.equal(dependent!.phase, 'blocked')
  assert.equal(calls.filter((call) => call.sid === 'b').length, 2)
  await assert.rejects(e.command({ action: 'retry', team, task: id, flag: true }, 'c'))
  await assert.rejects(e.command({ action: 'retry', team, task: id }), /超过重试次数/)
  await e.command({ action: 'retry', team, task: id, flag: true })
  await e.tick()
  assert.equal(calls.at(-1)?.sid, 'b')
  assert.match(calls.at(-1)!.body, /fix 1/)
})
test('zero team retries block automatic rework but preserve explicit owner rejection and plan review', () => {
  for (const [mode, reviewer, expected] of [
    ['auto', 'c', 'failed'],
    ['auto', 'user', 'ready'],
    ['plan', 'c', 'ready'],
  ] as const) {
    const { act, task, t } = fixture()
    act({ action: 'mode', mode })
    t.limits.retries = 0
    const id = task('b', { review: 'agent', reviewer: 'c' })
    const a = t.tasks[0]!
    Object.assign(a, { attempt: 1, phase: 'review', run: 'first' })
    act({ action: 'reject', task: id, text: 'fix' }, reviewer)
    assert.equal(a.phase, expected)
    assert.equal(a.approved, reviewer === 'user')
  }
})
test('review rejection observes the plan setting independently of team mode', () => {
  for (const mode of ['auto', 'plan'] as const) {
    const { act, task, t } = fixture()
    act({ action: 'mode', mode })
    act({ action: 'autoApprovePlans', revision: 0, flag: mode === 'plan' })
    t.limits.retries = 0
    const id = task('b', { review: 'agent', reviewer: 'c' })
    const a = t.tasks[0]!
    Object.assign(a, { attempt: 1, phase: 'review', run: 'first' })
    act({ action: 'reject', task: id, text: 'fix' }, 'c')
    assert.equal(a.phase, mode === 'plan' ? 'failed' : 'ready')
    assert.equal(a.approved, false)
  }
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
  assert.throws(() =>
    applyCommand(s, c, { action: 'message', team, text: 'no', sid: 'b' }, 'a', t.limits.hops),
  )
})

test('communication directory respects active workspace grants and never inspects solo history', async (t) => {
  const { e, host, c, act, team, s } = fixture()
  t.after(() => e.close())
  let reads = 0
  host.catalog = async () => {
    reads++
    return c
  }
  act({ action: 'member', sid: 'c', level: 'read', role: 'restricted' })
  act({ action: 'member', sid: 'b', role: 'backend', instructions: 'private prompt' })
  c.sessions[1]!.provider = 'acp-opencode'
  assert.equal(await e.memberContext('c'), undefined)
  assert.equal(await e.memberContext('solo'), undefined)
  assert.equal(reads, 0)
  const context = await e.memberContext('a')
  assert.ok(
    context && context.includes(team) && context.includes('backend') && context.includes('acp-opencode'),
  )
  assert.match(context, /结束本轮等待/)
  assert.doesNotMatch(context, /restricted|private prompt/)
  c.sessions[1]!.archived = true
  assert.equal(await e.memberContext('a'), undefined)
  c.sessions[1]!.archived = false
  c.sessions[1]!.wid = 'back'
  assert.equal(await e.memberContext('a'), undefined)
  c.sessions[1]!.wid = 'front'
  s.paused.push('b')
  assert.equal(await e.memberContext('a'), undefined)
})
test('peer messages deliver one final answer to the original session without MCP or echo loops', async (t) => {
  const { e, team, act, s, c, done, calls, disk } = fixture()
  t.after(() => e.close())
  act({ action: 'member', sid: 'b', role: 'API' })
  applyCommand(s, c, { action: 'team', workspace: 'front', title: 'private team', sid: 'b' })
  await e.command({ action: 'message', team, sid: 'b', text: 'which API?' }, 'a')
  await e.tick()
  assert.equal(calls[0]?.sid, 'b')
  assert.match(calls[0]!.body, /"sid":"a"/)
  assert.match(calls[0]!.body, /自动送回/)
  assert.doesNotMatch(calls[0]!.body, /private team/)
  await done()
  c.sessions[0]!.running = true
  await e.tick()
  assert.equal(calls.length, 1)
  c.sessions[0]!.running = false
  await e.tick()
  assert.equal(calls[1]?.sid, 'a')
  assert.match(calls[1]!.body, /result/)
  await assert.rejects(e.command({ action: 'message', team, sid: 'b', text: 'loop' }, 'a'))
  await done(1)
  await e.tick()
  assert.equal(calls.length, 2)
  assert.deepEqual(
    disk().jobs.map((j) => [j.replyMode, j.hop, j.phase]),
    [
      ['request', 1, 'received'],
      ['receipt', 2, 'received'],
    ],
  )
  assert.deepEqual(
    disk().teams[0]!.messages.map((m) => m.text),
    ['which API?', 'result'],
  )
})
test('an explicit tool reply wins over a duplicate final response', async (t) => {
  const { e, team, done, calls, disk } = fixture()
  t.after(() => e.close())
  await e.command({ action: 'message', team, sid: 'b', text: 'question' }, 'a')
  await e.tick()
  await e.command({ action: 'message', team, sid: 'a', text: 'explicit answer' }, 'b')
  await done()
  await e.tick()
  assert.equal(calls.length, 2)
  assert.match(calls[1]!.body, /explicit answer/)
  assert.doesNotMatch(calls[1]!.body, /result/)
  assert.deepEqual(
    disk().teams[0]!.messages.map((m) => m.text),
    ['question', 'explicit answer'],
  )
})
test('workers send one-way notices and keep their current task until delivery', async (t) => {
  const { e, team, task, calls, disk, done, c, act } = fixture()
  t.after(() => e.close())
  c.sessions[1]!.provider = 'acp-claude'
  c.sessions[2]!.provider = 'acp-opencode'
  for (const sid of ['b', 'c']) act({ action: 'member', sid })
  const first = task('b')
  task('a', { deps: [first] })
  await e.tick()
  assert.match(calls[0]!.body, /单向通知/)
  assert.doesNotMatch(calls[0]!.body, /结束本轮等待|应答会自动送回/)
  const notice = await e.command({ action: 'message', team, sid: 'c', text: 'API ready' }, 'b')
  assert.match(notice.note, /单向通知/)
  await assert.rejects(e.command({ action: 'wait', team, deps: [first] }, 'b'))
  await e.tick()
  assert.equal(calls[1]!.sid, 'c')
  assert.match(calls[1]!.body, /单向通知/)
  assert.doesNotMatch(calls[1]!.body, /自动送回|结束本轮等待/)
  await assert.rejects(e.command({ action: 'message', team, sid: 'b', text: 'echo' }, 'c'))
  await done(1)
  await e.tick()
  assert.equal(calls.length, 2)
  assert.deepEqual(
    disk().jobs.map((j) => j.replyMode),
    ['notice'],
  )
  assert.deepEqual(
    disk().teams[0]!.tasks.map((a) => a.phase),
    ['running', 'blocked'],
  )
  await e.command({ action: 'report', team, task: first, text: 'verified API' }, 'b')
  await done()
  assert.deepEqual(
    disk().teams[0]!.tasks.map((a) => a.phase),
    ['done', 'ready'],
  )
  assert.equal(disk().teams[0]!.tasks[0]!.result, 'verified API')
})
test('replying to a peer can notify a third member without starting a nested question', async (t) => {
  const { e, team, calls, disk, done } = fixture()
  t.after(() => e.close())
  await e.command({ action: 'message', team, sid: 'b', text: 'which API?' }, 'a')
  await e.tick()
  assert.doesNotMatch(calls[0]!.body, /结束本轮等待/)
  await e.command({ action: 'message', team, sid: 'c', text: 'FYI' }, 'b')
  await e.tick()
  assert.equal(calls[1]!.sid, 'c')
  await done(1)
  await done(0)
  await e.tick()
  assert.equal(calls[2]!.sid, 'a')
  assert.match(calls[2]!.body, /which API\?/)
  await done(2)
  await e.tick()
  assert.equal(calls.length, 3)
  assert.deepEqual(
    disk().jobs.map((j) => j.replyMode),
    ['request', 'notice', 'receipt'],
  )
})
test('two identical answers stay paired to their questions while the caller is busy', async (t) => {
  const { e, c, team, done, calls } = fixture()
  t.after(() => e.close())
  c.sessions[0]!.running = true
  for (const [i, text] of ['first question', 'second question'].entries()) {
    await e.command({ action: 'message', team, sid: 'b', text }, 'a')
    await e.tick()
    await done(i)
  }
  c.sessions[0]!.running = false
  await e.tick()
  assert.match(calls[2]!.body, /first question/)
  await done(2)
  await e.tick()
  assert.match(calls[3]!.body, /second question/)
})
test('switching to manual or downgrading access withdraws queued peer replies', async (t) => {
  for (const change of [
    { action: 'mode', mode: 'manual' },
    { action: 'member', sid: 'b', level: 'read' },
  ] as const) {
    const { e, team, done, calls } = fixture()
    t.after(() => e.close())
    await e.command({ action: 'message', team, sid: 'b', text: 'hello' }, 'a')
    await e.tick()
    await done()
    await e.command({ team, ...change })
    await e.tick()
    assert.equal(calls.length, 1)
  }
})
test('a one-hop budget advertises only a notification to both members', async (t) => {
  const { e, team, t: group, calls, disk, done } = fixture()
  t.after(() => e.close())
  group.limits.hops = 1
  const result = await e.command({ action: 'message', team, sid: 'b', text: 'hello' }, 'a')
  assert.match(result.note, /单向通知/)
  await e.tick()
  assert.match(calls[0]!.body, /单向通知/)
  assert.doesNotMatch(calls[0]!.body, /自动送回/)
  await done()
  assert.equal(disk().jobs.length, 1)
})
test('a moved sender cannot wake a peer from a stale queue', async (t) => {
  const { e, team, c, calls } = fixture()
  t.after(() => e.close())
  await e.command({ action: 'message', team, sid: 'a', text: 'hello' }, 'b')
  c.sessions[1]!.wid = 'back'
  await e.tick()
  assert.equal(calls.length, 0)
})
test('revocation during native session lookup cancels the pending delivery', async (t) => {
  for (const change of [
    { action: 'mode', mode: 'manual' },
    { action: 'member', sid: 'b', level: 'read' },
  ] as const) {
    const { e, team, host, calls, disk } = fixture()
    t.after(() => e.close())
    await e.command({ action: 'message', team, sid: 'a', text: 'hello' }, 'b')
    const send = host.send
    host.send = async (...args) => {
      await e.command({ team, ...change })
      return send(...args)
    }
    await e.tick()
    assert.equal(calls.length, 0)
    assert.equal(disk().jobs[0]?.phase, 'cancelled')
  }
})
test('a peer reply respects hop limits, revocation and non-peer wake semantics', async (t) => {
  for (const scenario of ['lastHop', 'read', 'manual', 'owner', 'broadcast', 'failure']) {
    const { e, team, t: group, calls, disk } = fixture()
    t.after(() => e.close())
    if (scenario === 'lastHop') group.limits.hops = 1
    await e.command(
      { action: 'message', team, sid: scenario === 'broadcast' ? '*' : 'b', text: 'hello' },
      scenario === 'owner' ? 'user' : 'a',
    )
    await e.tick()
    if (scenario === 'read') await e.command({ action: 'member', team, sid: 'b', level: 'read' })
    if (scenario === 'manual') await e.command({ action: 'mode', team, mode: 'manual' })
    for (const call of calls)
      call.finish({
        status: scenario === 'failure' ? 'failed' : 'completed',
        text: 'result',
        tokens: 1,
        proof: '',
      })
    await flush()
    assert.equal(
      disk().jobs.some((j) => j.replyMode === 'receipt'),
      false,
      scenario,
    )
  }
})
test('a verified return after restart reaches the asking peer once, without replaying its request', async (t) => {
  const { e, host, act, s, disk } = fixture()
  t.after(() => e.close())
  act({ action: 'message', sid: 'b', text: 'hello' }, 'a')
  Object.assign(s.jobs[0]!, { phase: 'sent', run: 'run1' })
  host.receipt = async () => ({ status: 'completed', text: 'verified', proof: '', tokens: 8 })
  await e.start()
  await e.start()
  assert.equal(disk().teams[0]?.used, 8)
  assert.equal(disk().teams[0]?.messages.at(-1)?.text, 'verified')
  assert.deepEqual(
    disk().jobs.map((j) => [j.sid, j.phase]),
    [
      ['b', 'received'],
      ['a', 'queued'],
    ],
  )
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
  t.members[1]!.instructions = 'api_key=fixture'
  assert.throws(() => act({ action: 'template' }), /敏感/)
  t.members[1]!.instructions = '核对输出'
  t.members[1]!.level = 'manage'
  act({ action: 'template' })
  const template = s.templates[0]!
  assert.ok(!('sid' in template.roles[0]!))
  assert.equal(template.roles[1]!.level, 'work')
  assert.equal(template.roles[1]!.provider, '')
  assert.equal(template.roles[1]!.instructions, '核对输出')
  s.paused.push('b')
  assert.throws(() => applyCommand(s, c, {
    action: 'team', title: 'copy', workspace: 'front', template: template.id, deps: ['b','a'],
  }), /暂缓/)
  s.paused = []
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
  assert.ok(
    excerpt(Array.from({ length: 20 }, () => ({ role: 'user', text: 'a'.repeat(4000) }))).length < 7000,
  )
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

test('a text-only worker gets its acceptance criteria without the original recruitment order or tool suggestions', async (test) => {
  const { e, task, calls, t } = fixture()
  test.after(() => e.close())
  t.goal = '复用历史会话，新增一位成员。其他人处理账单。'
  task('b', { text: '只回复结果，不调用工具。' })
  t.missions![0]!.request = t.goal
  await e.tick()
  assert.match(calls[0]!.body, /只回复结果，不调用工具/)
  assert.doesNotMatch(calls[0]!.body, /新增一位|账单|super_team|通讯录|写入范围/)
})

test('a preliminary report cannot leak into team delivery after a declined operation', async (t) => {
  const { e, task, team, calls, disk } = fixture()
  t.after(() => e.close())
  const id = task('b')
  await e.tick()
  await e.command({ action: 'report', team, task: id, text: 'preliminary' }, 'b')
  calls[0]!.finish({ status: 'failed', tokens: 3, proof: '', text: '未获批准' })
  await flush()
  const row = disk().teams[0]!.tasks[0]!
  assert.equal(row.result, '未获批准')
  assert.equal(row.phase, 'failed')
  assert.doesNotMatch(JSON.stringify(disk().jobs), /preliminary/)
})

test('a missing bridge blocks only the external member and keeps queued messages without consuming a retry', async (test) => {
  const { t, c, host, act, task, calls, e, disk, done } = fixture()
  test.after(() => e.close())
  const native = c.sessions.find((x) => x.id === 'c')!
  native.provider = 'dsh'
  t.members.find((m) => m.sid === 'c')!.provider = 'dsh'
  let enabled = false
  host.canDispatch = async (provider, sid) => provider === 'dsh' || (enabled && sid === 'b')
  task('b')
  task('c')
  act({ action: 'message', sid: 'b', text: 'ping' })
  await e.tick()
  assert.deepEqual(
    calls.map((x) => x.sid),
    ['c'],
  )
  const check = () => {
    const step = disk().teams[0]!.tasks[0]!
    assert.equal(step.phase, 'ready')
    assert.equal(step.attempt, 0)
    assert.equal(disk().jobs[0]!.phase, 'queued')
  }
  check()
  await done()
  enabled = true
  const row = c.sessions.find((x) => x.id === 'b')!
  row.provider = 'dsh'
  await e.tick()
  check()
  row.provider = 'acp-codex'
  await e.tick()
  assert.equal(calls[1]?.sid, 'b')
  await done(1)
  await e.tick()
  assert.equal(calls[2]?.sid, 'b')
  await done(2)
  assert.equal(disk().teams[0]!.tasks[0]!.attempt, 1)
})

function repairFixture() {
  const f = fixture()
  f.act({ action: 'mode', mode: 'auto' })
  const id = f.task('b', { review: 'check', proof: 'TEST_OK', text: 'ORIGINAL_WRITE', files: ['ui/'] })
  const step = () => f.disk().teams[0]!.tasks[0]!
  const reply = async (text = '修复：只核对测试条件') => {
    f.calls[1]!.finish({ status: 'completed', tokens: 6, text, proof: '' })
    await flush()
  }
  return { ...f, id, step, reply }
}

test('verified mismatch gets a bounded supervisor handoff, scoped fix and a new native proof', async (t) => {
  const { e, team, done, step, calls, disk, reply, c } = repairFixture()
  t.after(() => e.close())
  await e.tick()
  await done(0, 'TEST_FAILED')
  assert.equal(step().recovery?.state, 'assessing')
  assert.equal(step().recovery?.owner, 'a')
  assert.equal(step().history?.[0]?.phase, 'failed')
  assert.equal(step().history?.[0]?.proof, 'TEST_FAILED')
  assert.equal(step().phase, 'blocked')
  const card = projectDesk(await e.snapshot()).cards[0]!
  assert.equal(card.group, 'running')
  assert.match(card.activity, /核对/)
  await e.tick()
  assert.deepEqual(
    calls.map((x) => x.sid),
    ['b', 'a'],
  )
  await assert.rejects(e.command({ team, action: 'task', sid: 'c', title: 'extra' }, 'a'), /只接收消息/)
  c.sessions[0]!.pending = 1
  await e.tick()
  const desk = projectDesk(await e.snapshot())
  assert.equal(desk.issues.length, 1)
  assert.equal(desk.issues[0]?.sid, 'a')
  assert.equal(desk.issues[0]?.mid, card.mid)
  assert.equal(desk.issues[0]?.reason, '等待答复')
  c.sessions[0]!.pending = 0
  await reply()
  assert.equal(step().recovery?.state, 'fixing')
  await e.tick()
  assert.deepEqual(
    calls.map((x) => x.sid),
    ['b', 'a', 'b'],
  )
  assert.match(calls[2]!.body, /只核对测试条件/)
  assert.match(calls[2]!.body, /ui\//)
  assert.doesNotMatch(calls[2]!.body, /ORIGINAL_WRITE/)
  await done(2, 'TEST_OK')
  assert.equal(step().recovery?.state, 'resolved')
  assert.equal(step().phase, 'done')
  assert.deepEqual(
    step().history?.map((h) => [h.phase, h.tokens]),
    [
      ['failed', 17],
      ['done', 17],
    ],
  )
  assert.equal(disk().teams[0]?.used, 40)
  assert.equal(disk().teams[0]?.missions?.[0]?.planningTokens, 6)
  assert.equal(disk().teams[0]?.missions?.[0]?.planningCount, 1)
  assert.equal(projectDesk(await e.snapshot()).cards[0]?.tokens, 40)
  assert.doesNotMatch(calls[1]!.body, /TEST_FAILED/)
  assert.equal(disk().jobs.filter((j) => j.recovery).length, 1)
})

test('late guidance, missing owners, revoked grants and interrupted repairs always return control', async (t) => {
  for (const scenario of [
    'expired',
    'archived',
    'offline',
    'revoked',
    'leader',
    'uncertain',
    'wrong',
    'advice',
    'repeated',
    'restart',
  ]) {
    const { e, team, host, calls, done, step, reply, c, disk } = repairFixture()
    t.after(() => e.close())
    await e.tick()
    await done(0, 'TEST_FAILED')
    if (scenario === 'archived') c.sessions[0]!.archived = true
    if (scenario === 'offline') c.sessions[0]!.unavailable = 'Bridge 未安装'
    await e.tick()
    if (scenario === 'archived' || scenario === 'offline') assert.equal(calls.length, 1)
    else if (scenario === 'restart') {
      await e.close()
      const restarted = new Engine(host, state.parse(disk()), async () => {})
      t.after(() => restarted.close())
      await restarted.start()
      await restarted.tick()
      const step = (await restarted.snapshot()).data.teams[0]!.tasks[0]!
      assert.equal(step.recovery?.state, 'escalated')
      assert.equal(calls.length, 2)
      continue
    } else if (scenario === 'repeated') {
      await reply()
      await e.tick()
      await done(2, 'FAILED_AGAIN')
      assert.equal(step().phase, 'review')
      assert.equal(step().attempt, 2)
    } else if (scenario === 'uncertain') {
      calls[1]!.finish({ status: 'unknown', tokens: 0, text: '修复：迟到的意见', proof: '' })
      await flush()
    } else {
      if (scenario === 'expired')
        await e.workflowWrite((s) => {
          s.teams[0]!.tasks[0]!.recovery!.until = 1
        })
      if (scenario === 'revoked') {
        await e.command({ team, action: 'autoApprovePlans', flag: false, revision: disk().revision })
        await e.command({ team, action: 'autoApprovePlans', flag: true, revision: disk().revision })
      }
      if (scenario === 'leader') await e.command({ team, action: 'leader', sid: 'c' })
      await reply(
        scenario === 'advice' ? '人工：需要确认' : scenario === 'wrong' ? '修复：foo\n派发：bar' : undefined,
      )
    }
    assert.equal(step().recovery?.state, 'escalated', scenario)
    const old = calls.length
    await e.tick()
    assert.equal(calls.length, old, scenario)
    assert.equal(projectDesk(await e.snapshot()).cards[0]!.group, 'attention')
  }
})

test('a worker failure report stays provisional until the matching native end, with no denied or uncertain retry', async (t) => {
  for (const status of ['completed', 'failed', 'unknown', 'cancelled'] as const) {
    const { e, team, id, step, disk, calls } = repairFixture()
    t.after(() => e.close())
    await e.tick()
    await e.command({ team, task: id, action: 'report', flag: true, text: 'bad assertion' }, 'b')
    assert.equal(step().phase, 'running')
    assert.equal(disk().jobs.length, 0)
    calls[0]!.finish({ status, tokens: 9, proof: '', text: 'end' })
    await flush()
    if (status === 'completed') assert.equal(step().recovery?.state, 'assessing')
    else {
      assert.equal(step().phase, status)
      assert.equal(step().result, 'end')
      assert.equal(step().recovery, undefined)
      assert.equal(
        disk().jobs.some((j) => j.recovery),
        false,
      )
    }
  }
})

test('missing proof, zero retries and disabled automation cannot authorize repair', async (t) => {
  for (const scenario of ['empty', 'none', 'revoked', 'manual']) {
    const { e, act, t: team, done, step } = repairFixture()
    t.after(() => e.close())
    if (scenario === 'none') team.limits.retries = 0
    if (scenario === 'manual') act({ action: 'mode', mode: 'manual' })
    if (scenario === 'revoked') act({ action: 'autoApprovePlans', flag: false, revision: 0 })
    await e.tick()
    await done(0, scenario === 'empty' ? '' : 'TEST_FAILED')
    assert.equal(step().phase, 'review', scenario)
    assert.equal(step().recovery, undefined)
  }
})

test('only identical known blockers in one mission share one item, native questions stay distinct', async (t) => {
  const { e, c, t: team, task } = fixture()
  t.after(() => e.close())
  task('b')
  task('c', { mission: team.tasks[0]!.mission })
  task('b')
  for (const r of c.sessions.slice(1)) r.unavailable = '内核离线'
  const grouped = projectDesk(await e.snapshot())
  assert.equal(grouped.issues.length, 2)
  assert.ok(grouped.issues.some((i) => i.taskTitle === '同一问题影响 2 个步骤'))
  c.sessions[2]!.provider = 'acp-other'
  assert.equal(projectDesk(await e.snapshot()).issues.length, 3)
  for (const r of c.sessions.slice(1)) r.pending = 1
  assert.equal(projectDesk(await e.snapshot()).issues.filter((i) => i.reason === '会话等待答复').length, 2)
})

test('revocation while the native session is loading cancels a correction before followup', async (t) => {
  const { e, team, host, done, step, reply, calls, disk } = repairFixture()
  t.after(() => e.close())
  await e.tick()
  await done(0, 'FAILED')
  await e.tick()
  await reply()
  const send = host.send
  host.send = async (...args) => {
    await e.command({ team, action: 'autoApprovePlans', flag: false, revision: disk().revision })
    return send(...args)
  }
  await e.tick()
  assert.equal(calls.length, 2)
  assert.equal(step().attempt, 1)
  assert.equal(step().recovery?.state, 'escalated')
})

test('a lost Bridge binding hands the problem back instead of waiting on a disconnected owner', async (t) => {
  const { e, host, done, step, calls } = repairFixture()
  t.after(() => e.close())
  await e.tick()
  await done(0, 'FAILED')
  host.canDispatch = async (_provider, sid) => sid !== 'a'
  await e.tick()
  assert.equal(step().recovery?.handoff, '负责人不可用')
  assert.equal(calls.length, 1)
  assert.equal(projectDesk(await e.snapshot()).cards[0]?.group, 'attention')
})

test('a recovered diagnosis receipt is consumed once and does not resend either original turn', async (t) => {
  const { e, host, done, calls, disk } = repairFixture()
  await e.tick()
  await done(0, 'FAILED')
  await e.tick()
  await e.close()
  const sent = disk().jobs.find((j) => j.recovery)!
  host.receipt = async (sid, run) => {
    assert.equal(sid, 'a')
    assert.equal(run, sent.run)
    return { status: 'completed', text: '修复：只修正测试', proof: '', tokens: 3 }
  }
  let store = disk()
  const restarted = new Engine(host, state.parse(store), async (s) => {
    store = s
  })
  t.after(() => restarted.close())
  await restarted.start()
  await restarted.start()
  assert.equal(store.teams[0]!.missions![0]?.planningCount, 1)
  assert.equal(store.teams[0]!.missions![0]?.planningTokens, 3)
  await restarted.tick()
  assert.deepEqual(
    calls.map((c) => c.sid),
    ['b', 'a', 'b'],
  )
  assert.match(calls[2]!.body, /只修正测试/)
  assert.doesNotMatch(calls[2]!.body, /ORIGINAL_WRITE/)
})

test('a cancelled or unverifiable native correction cannot silently close a handoff or run again', async (t) => {
  for (const status of ['cancelled', 'failed', 'unknown'] as const) {
    const { e, done, calls, reply, step } = repairFixture()
    t.after(() => e.close())
    await e.tick()
    await done(0, 'FAILED')
    await e.tick()
    await reply()
    await e.tick()
    calls[2]!.finish({ status, tokens: 9, text: 'unverified', proof: '' })
    await flush()
    assert.equal(step().phase, status)
    assert.equal(step().recovery?.state, 'escalated')
    assert.equal(projectDesk(await e.snapshot()).cards[0]!.group, 'attention')
    await e.tick()
    assert.equal(calls.length, 3)
  }
})

test('one sign-in problem stays grouped after DSH clears blank rows and opens the whole request', async (t) => {
  const { e, task, c, t: team } = fixture()
  t.after(() => e.close())
  task('b')
  task('c', { mission: team.tasks[0]!.mission })
  const failureHint = '请先完成登录。如有「恢复选项」，请重新连接原会话并核对上次结果。'
  for (const a of team.tasks) Object.assign(a, { phase: 'failed', failureHint, result: failureHint })
  c.sessions.splice(1)
  const desk = projectDesk(await e.snapshot())
  assert.equal(desk.issues.length, 1)
  const item = desk.issues[0]!
  assert.equal(item.taskTitle, '同一问题影响 2 个步骤')
  assert.equal(item.reason, '请先完成登录')
  assert.equal(item.mid, team.tasks[0]!.mission)
  assert.equal(item.task, '')
  assert.equal(item.sid, '')
  assert.equal(team.tasks[0]?.result, failureHint)
  team.members[2]!.provider = 'acp-second'
  assert.equal(projectDesk(await e.snapshot()).issues.length, 2)
})
