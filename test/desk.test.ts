import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as flush } from 'node:timers/promises'
import { type Catalog, type State, fresh, state } from '../src/shared/schema.ts'
import { applyCommand } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import type { Host } from '../src/host/runtime.ts'
import { addMission } from '../src/host/missions.ts'
import { normalizeDesk, projectDesk, runDesk, addressBot } from '../src/host/desk.ts'
import { desk } from '../src/shared/desk.ts'

function fixture() {
  const data = fresh()
  const catalog: Catalog = {
    sessions: ['a', 'b'].map((id) => ({
      id,
      title: id,
      model: 'test',
      wid: id,
      child: false,
      archived: false,
      pending: 0,
      running: false,
      provider: 'dsh',
    })),
    workspaces: ['a', 'b'].map((id) => ({ id, title: id, path: '/' + id })),
    providers: [],
  }
  const team = () =>
    applyCommand(data, catalog, { action: 'team', workspace: 'a', sid: 'a', title: 'Review', mode: 'plan' })
  const tid = team()
  team()
  normalizeDesk(data)
  const t = data.teams[0]!
  return { data, catalog, tid, t }
}

test('upgrades retain stable, unique handles and never recycle numbers', () => {
  const { data, t, tid, catalog } = fixture()
  addMission(t, 'one')
  normalizeDesk(data)
  assert.deepEqual(
    data.teams.map((x) => x.bot?.handle),
    ['review', 'review-2'],
  )
  assert.throws(() =>
    runDesk(data, catalog, { action: 'bot', tid, revision: 0, bot: { ...t.bot!, handle: 'review-2' } }),
  )
  assert.throws(() =>
    runDesk(data, catalog, { action: 'bot', tid, revision: 2, bot: { ...t.bot!, handle: 'wrong' } }),
  )
  t.name = 'new title'
  t.missions = []
  addMission(t, 'two')
  normalizeDesk(data)
  const saved = state.parse(data)
  assert.equal(saved.teams[0]!.bot!.handle, 'review')
  assert.equal(saved.teams[0]!.missions![0]!.code, 'SAT-2')
})
test('legacy delivery cannot leave a 5/5 group stuck in running, modern work needs acceptance', () => {
  const { data, t, tid, catalog } = fixture()
  for (let i = 0; i < 6; i++) {
    applyCommand(data, catalog, { action: 'task', team: tid, title: 'work', sid: 'a' })
    t.tasks[i]!.phase = 'done'
    if (i < 5) delete t.tasks[i]!.mission
  }
  t.missions = t.missions!.slice(-1)
  normalizeDesk(data)
  const view = desk.parse(projectDesk({ ...catalog, data }))
  assert.equal(view.cards.find((x) => x.mid === 'legacy')?.group, 'done')
  assert.equal(view.cards.find((x) => x.code)?.reason, '待终验')
})
test('owner addressing is pinned, retries are idempotent, status reads never start a planner', () => {
  const { data, catalog, tid, t } = fixture()
  const send = (key: string, text: string, target = tid) =>
    addressBot(data, catalog, 'b', key, 'review', text, target)
  assert.throws(() => send('wrong', 'look', 'not-my-team'))
  const a = send('1', 'only this')
  assert.deepEqual(send('1', 'only this'), a)
  assert.throws(() => send('1', 'other'))
  assert.throws(() => send('2', 'SAT-99 进度'))
  assert.match(send('3', 'SAT-1 进度').note, /规划中/)
  assert.equal(data.jobs.length, 1)
  assert.equal(t.missions?.length, 1)
  t.bot!.accepting = false
  assert.throws(() => send('4', 'new'), /暂停/)
  assert.equal(data.jobs.length, 1)
})
test('failed plans are recoverable, supplements remain in the same mission, private goals stay out of summaries', async () => {
  const { data, catalog, t, tid } = fixture()
  let disk: State = data,
    round = 0
  t.goal = 'PRIVATE GOAL'
  const host = {
    catalog: async () => catalog,
    send: async () => ({
      stop: () => true,
      finished: Promise.resolve({
        status: 'completed',
        proof: '',
        tokens: 3,
        text: round++
          ? JSON.stringify({ tasks: [{ title: 'step', sid: 'a', text: 'brief' }] })
          : 'invalid plan',
      }),
    }),
  } as unknown as Host
  const e = new Engine(host, data, async (next) => {
    disk = next
  })
  const address = (text: string) =>
    e.workflowWrite((s, c) => addressBot(s, c, 'b', text, 'review', text, tid))
  const tick = async () => {
    await e.tick()
    await flush()
  }
  await address('hello')
  await tick()
  const m = disk.teams[0]!.missions![0]!
  assert.equal(m.pending, 'hello')
  assert(!m.planning)
  const dto = projectDesk({ ...catalog, data: disk })
  assert.match(dto.cards[0]!.reason, /核对/)
  assert.doesNotMatch(JSON.stringify(dto), /PRIVATE GOAL|invalid plan/)
  await e.workflowWrite((s, c) => runDesk(s, c, { action: 'start', tid, revision: s.revision, mid: m.id }))
  await tick()
  await address('SAT-1 扩大范围')
  await tick()
  const after = disk.teams[0]!
  assert.equal(after.missions?.length, 1)
  assert.equal(after.missions?.[0]?.request, 'hello\n补充：扩大范围')
  assert.equal(after.tasks.length, 2)
  assert(after.tasks.every((a) => a.mission === m.id && !a.approved))
  await e.close()
})
test('waiting for the owner and idle stalls surface independently without replay or premature acceptance', () => {
  const { data, catalog, tid, t } = fixture()
  applyCommand(data, catalog, { action: 'task', team: tid, sid: 'a', title: 'only task' })
  const task = t.tasks[0]!
  Object.assign(task, { phase: 'running', started: 1 })
  normalizeDesk(data)
  const view = () => projectDesk({ ...catalog, data }, 2_000_000)
  assert.match(view().cards[0]!.reason, /空闲/)
  catalog.sessions[0]!.pending = 1
  task.phase = 'waiting'
  assert.equal(view().issues.length, 1)
  assert.equal(view().issues[0]?.reason, '等待答复')
  assert.equal(view().issues[0]?.taskTitle, task.title)
  task.phase = 'done'
  t.missions![0]!.pending = 'detail'
  assert.throws(() =>
    applyCommand(data, catalog, { action: 'acceptMission', team: tid, mission: task.mission, revision: 0 }),
  )
  assert(!data.jobs.length)
})
