import { missionsOf } from '../src/shared/missions.ts'
import { assignmentScope, record } from '../src/host/missions.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCommand, findTeam, next, refresh } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import { chatGoal, prepareChat, commitChat } from '../src/host/chat.ts'
import { fresh, state, type Catalog } from '../src/shared/schema.ts'
import { card, dependencyLayout, roundTasks } from '../src/client/layout.ts'

function setup() {
  const s = fresh()
  const c: Catalog = {
    sessions: ['lead', 'front', 'api', 'child', 'disabled'].map((id, i) => ({
      id,
      title: id,
      provider: 'acp-codex',
      model: 'm',
      wid: i === 2 ? 'server' : 'web',
      archived: i === 4,
      child: i === 3,
      running: false,
      pending: 0,
    })),
    workspaces: ['web', 'server'].map((id) => ({ id, path: '/' + id, title: id })),
    providers: [],
  }
  const create = (mode: 'auto' | 'plan' = 'auto') => {
    const id = applyCommand(s, c, { action: 'team', title: 'work', sid: 'lead', workspace: 'web', mode })
    for (const sid of ['front', 'api']) applyCommand(s, c, { action: 'member', sid, team: id, level: 'work' })
    return findTeam(s, id)
  }
  const e = new Engine(
    {
      catalog: async () => c,
      models: async () => [],
      create: async (q) => {
        const id = 'new'
        c.sessions.push({ ...c.sessions[0]!, id, title: q.title ?? id })
        return id
      },
      rename: async (id, title) => {
        c.sessions.find((r) => r.id === id)!.title = title
      },
      history: async () => '',
      children: async () => [],
      send: async () => undefined,
    },
    s,
    async () => {},
  )
  return { s, c, create, e }
}
const three =
  '1. 页面 | W2 | - | 返回前端结果\n2. 接口 | W3 | - | 返回后端结果\n3. 独立验收 | +pi:验收 | 1,2 | 核对交付'
const output = (text: string) => ({ status: 'completed' as const, tokens: 4, proof: '', text })
test('parallel tool assignments share a goal root and need only one final acceptance', async () => {
  const { create, e } = setup()
  const team = create().id
  const scope = assignmentScope([
    { type: 'goal/change', data: { goal: { id: 'g', phase: 'active', objective: '项目：具体描述' } } },
    { type: 'turn/start', data: { turn: 5 } },
  ])
  assert.deepEqual(scope, { key: 'goal:g', title: '项目' })
  const q = { action: 'task', team, title: '调研', sid: 'front', unit: 'phase0-research' } as const
  await Promise.all(
    ['front', 'api', 'front'].map((sid, i) => e.command({ ...q, title: '调研' + i, sid }, 'lead', scope)),
  )
  const t = findTeam(state.parse((await e.snapshot()).data), team)
  assert.equal(t.missions?.length, 1)
  assert.equal(t.tasks.length, 3)
  t.tasks[0]!.phase = 'done'
  const root = missionsOf(t)[0]!
  assert.equal(root.completedSteps, 1)
  assert.equal(root.steps.length, 3)
  assert.equal(root.units.length, 1)
  assert.equal(root.ready, false)
  for (const a of t.tasks) a.phase = 'done'
  assert.deepEqual(
    missionsOf(t).map((r) => r.status),
    ['待终验'],
  )
  const other = { key: 'goal:h', title: '另一项目' }
  await e.command(q, 'lead', other)
  await e.command({ ...q, mission: root.id }, 'lead', other)
  await e.command(q, 'user', scope)
  const roots = missionsOf(findTeam((await e.snapshot()).data, team))
  assert.equal(roots.length, 3)
  assert.equal(roots.find((r) => r.id === root.id)?.steps.length, 4)
})
test('a closed goal does not capture a new turn and finished turns are not reused', () => {
  const events = [
    { type: 'goal/change', data: { goal: { id: 'g', phase: 'active' } } },
    { type: 'goal/change', data: { goal: null } },
    { type: 'turn/start', data: { turn: 6 } },
  ]
  assert.equal(assignmentScope(events)?.key, 'turn:6')
  assert.equal(assignmentScope([...events, { type: 'turn/end', data: { turn: 6 } }]), undefined)
})
test('only direct owner requests opt into conversation orchestration', () => {
  const u = { kind: 'user' }
  assert.equal(chatGoal(u, '编排：实现登录'), '实现登录')
  assert.ok(chatGoal(u, '请让前后端一起完成登录'))
  for (const text of [
    '前后端一起完成有什么好处？',
    '如何编排：实现登录',
    '不要编排：需求',
    '普通消息',
    '> 编排：执行',
  ])
    assert.equal(chatGoal(u, text), undefined)
  for (const source of [
    { kind: 'user', principal: { kind: 'guest' } },
    { kind: 'super-agent-team' },
    { kind: 'retry' },
    { kind: 'tool' },
  ])
    assert.equal(chatGoal(source, '编排：执行'), undefined)
})
test('new team uses leader and explicitly named, unique local roots only', () => {
  const { s, c } = setup()
  const p = prepareChat(s, c, 'lead', '请 @front 协助 @api @child @disabled')
  assert.deepEqual(
    p.candidates.map((w) => w.sid),
    ['lead', 'front'],
  )
  const t = findTeam(s, commitChat(s, c, p, '1. 前端 | W2 | - | 返回结果'))
  assert.equal(t.members.length, 2)
  assert.equal(next(s, new Set())?.member.sid, 'front')
  c.sessions.push({ ...c.sessions[1]!, id: 'other' })
  assert.equal(prepareChat(fresh(), c, 'lead', '@front 帮忙').candidates.length, 1)
})
test('a longer session name takes precedence and email addresses never grant access', () => {
  const { s, c } = setup()
  c.sessions.push({ ...c.sessions[1]!, id: 'nested', title: 'front app' })
  assert.deepEqual(
    prepareChat(s, c, 'lead', 'test@front 协助 @front app 交付').candidates.map((w) => w.sid),
    ['lead', 'nested'],
  )
})
test('confirmed missing member never dispatches before dependencies and the plan gate', async () => {
  const { create, e } = setup(),
    t = create('plan')
  const p = await e.prepare('lead', '【work】并行交付')
  await e.complete(p, output(three))
  const get = async () => state.parse((await e.snapshot()).data)
  const a = await get(),
    task = a.teams[0]!.tasks[2]!
  assert.equal(task.vacancy?.engine, 'pi')
  await assert.rejects(
    e.command({ action: 'assign', team: t.id, task: task.id, sid: 'front' }, 'lead'),
    /仅工作区所有者/,
  )
  assert.equal(next(a, new Set()), undefined)
  await e.command({ action: 'plan', revision: a.revision, team: t.id })
  const b = await get()
  assert.equal(next(b, new Set(['front']))?.member.sid, 'api')
  b.teams[0]!.tasks.slice(0, 2).forEach((x) => (x.phase = 'done'))
  refresh(b)
  assert.equal(next(b, new Set()), undefined)
  const q = {
    action: 'spawn' as const,
    team: t.id,
    task: task.id,
    workspace: 'web',
    provider: 'acp-pi',
    model: 'pi',
    level: 'work' as const,
  }
  const results = await Promise.allSettled([e.command(q), e.command(q)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const d = await get(),
    team = d.teams[0]!
  assert.equal(team.tasks[2]!.phase, 'blocked')
  assert.equal(team.tasks[2]!.sid, 'new')
  team.tasks.slice(0, 2).forEach((x) => (x.phase = 'done'))
  refresh(d)
  assert.equal(next(d, new Set())?.member.sid, 'new')
  team.tasks[2]!.phase = 'done'
  refresh(d)
  refresh(d)
  assert.equal(d.jobs.filter((j) => j.sid === 'lead').length, 1)
})
test('chat receipts reflect the imported steps when approval changes during planning', async () => {
  for (const [mode, initial, final] of [
    ['plan', true, true],
    ['auto', false, false],
    ['plan', false, true],
    ['auto', true, false],
  ] as const) {
    const { e, create } = setup()
    const team = create(mode).id
    await e.command({ action: 'autoApprovePlans', team, flag: initial, revision: 0 })
    const p = await e.prepare('lead', 'review')
    await e.command({ action: 'autoApprovePlans', team, flag: final, revision: 1 })
    await e.complete(p, output('1. 页面 | W2 | - | 测试'))
    const data = (await e.snapshot()).data
    assert.equal(data.teams[0]!.tasks[0]!.approved, initial && final)
    assert.equal(!!next(data, new Set()), initial && final)
    assert.match(e.planResult(team, p).note, initial && final ? /已安排/ : /待确认/)
    await e.close()
  }
})
test('automatic plan approval preserves separate vacancy, scope, final acceptance and rework decisions', async () => {
  const { s, c, create, e } = setup()
  const t = create('plan')
  const set = { action: 'autoApprovePlans', team: t.id, flag: true, revision: 0 } as const
  applyCommand(s, c, set)
  const p = prepareChat(s, c, 'lead', 'large')
  commitChat(
    s,
    c,
    p,
    Array.from({ length: 9 }, (_, i) => i + 1 + '. 【交付' + i + '】测试 | W2 | - | 测试').join('\n'),
  )
  assert.equal(
    t.tasks.every((a) => a.approved),
    true,
  )
  assert.equal(next(s, new Set()), undefined)
  assert.match(e.planResult(t.id, p).note, /待确认/)
  const mission = t.tasks[0]!.mission
  applyCommand(s, c, { action: 'confirmScope', team: t.id, mission, revision: 0 })
  assert.ok(next(s, new Set()))
  for (const a of t.tasks) a.phase = 'done'
  assert.ok(!t.missions?.[0]?.accepted)
  const unfilled = prepareChat(s, c, 'lead', 'vacancy')
  commitChat(s, c, unfilled, '1. 验证 | +pi:检查 | - | 测试')
  assert.equal(t.tasks.at(-1)?.phase, 'blocked')
  assert.match(e.planResult(t.id, unfilled).note, /待补齐/)
  applyCommand(s, c, { ...set, flag: false })
  applyCommand(s, c, { action: 'rework', team: t.id, mission, revision: 0, task: t.tasks[0]!.id })
  assert.equal(t.tasks[0]!.approved, false)
  await e.close()
})
test('switching approval off and back on cannot release an earlier chat plan', async () => {
  const { create, e } = setup()
  const team = create('auto').id
  const p = await e.prepare('lead', 'test')
  await e.command({ action: 'autoApprovePlans', team, flag: false, revision: 0 })
  await e.command({ action: 'autoApprovePlans', team, flag: true, revision: 1 })
  await e.complete(p, output('1. 测试 | W2 | - | 验收'))
  assert.match(e.planResult(team, p).note, /待确认/)
  assert.equal(next((await e.snapshot()).data, new Set()), undefined)
  await e.close()
})
test('malformed or stale plan cannot import a prefix, invoke tools or increase authorization', async () => {
  const { create, e, c } = setup(),
    t = create()
  const p = await e.prepare('lead', 'review')
  for (const bad of [
    '2. typo | W1 | - | test',
    '1. a | W1 | - | valid\n2. b | W2 | 2 | loop',
    '1. a | W100 | - | injection',
    '1. a | +pi:QA | - | job\n{"action":"spawn"}',
  ]) {
    await assert.rejects(e.complete(p, output(bad)))
  }
  c.sessions[2]!.wid = 'web'
  await assert.rejects(e.complete(p, output(three)))
  assert.equal((await e.snapshot()).data.teams[0]?.tasks.length, 0)
  await e.command({ action: 'member', team: t.id, sid: 'front', level: 'read' })
  assert.equal(
    (await e.prepare('lead', 'test')).candidates.some((m) => m.sid === 'front'),
    false,
  )
})
test('an authorized follow-up references existing dependencies without replay', () => {
  const { s, c, create } = setup(),
    t = create()
  commitChat(s, c, prepareChat(s, c, 'lead', 'review'), three)
  const prior = t.tasks[0]!
  commitChat(s, c, prepareChat(s, c, 'lead', 'add'), '1. 补充 | W2 | P1 | 追加')
  assert.deepEqual(t.tasks.at(-1)?.deps, [prior.id])
  assert.equal(t.tasks.length, 4)
  for (const a of t.tasks) a.phase = 'done'
  t.tasks[3]!.created += 10
  assert.deepEqual(
    roundTasks(t.tasks, t.tasks[3]!.created).map((a) => a.id),
    [prior.id, t.tasks[3]!.id],
  )
})
test('Dagre preserves all joins and maps horizontal and narrow layouts without overlaps', () => {
  const tasks = [
    { id: 'first', deps: [] },
    { id: 'parallel', deps: [] },
    { id: 'join', deps: ['first', 'parallel'] },
  ]
  for (const vertical of [true, false]) {
    const g = dependencyLayout(tasks, vertical)
    assert.equal(g.edges.length, 2)
    assert.ok(g.edges.every((e) => !e.path.includes('NaN')))
    const axis = vertical ? 'y' : 'x'
    assert.ok(g.positions.get('join')![axis] > g.positions.get('first')![axis])
    assert.notDeepEqual(g.positions.get('first'), g.positions.get('parallel'))
  }
})

test('compact cards retain a gap for parallel branches and room for the join', () => {
  const tasks = [
    { id: 'front', deps: [] },
    { id: 'api', deps: [] },
    { id: 'qa', deps: ['front', 'api'] },
  ]
  for (const vertical of [false, true]) {
    const { positions } = dependencyLayout(tasks, vertical)
    const front = positions.get('front')!,
      api = positions.get('api')!,
      qa = positions.get('qa')!
    const gap = vertical ? Math.abs(front.x - api.x) - card.width : Math.abs(front.y - api.y) - card.height
    assert.ok(gap >= 10 && gap <= 18)
    assert.ok(vertical ? qa.y >= front.y + card.height + 20 : qa.x >= front.x + card.width + 20)
  }
})

test('team member provider preference persists independently of existing members and requires owner', () => {
  const { s, c, create } = setup()
  const t = create('auto')
  const before = structuredClone(t.members)
  c.providers.push({ id: 'acp-pi', name: 'Pi' })
  const set = { action: 'memberProvider', team: t.id, provider: 'acp-pi' } as const
  assert.throws(() => applyCommand(s, c, set, 'lead'), /所有者/)
  assert.throws(() => applyCommand(s, c, { ...set, provider: 'unknown' }), /不可用/)
  applyCommand(s, c, set)
  assert.equal(state.parse(s).teams[0]?.memberProvider, 'acp-pi')
  assert.deepEqual(before, t.members)
  applyCommand(s, c, { action: 'memberProvider', team: t.id })
  assert.equal(t.memberProvider, undefined)
})

test('one deliverable can span agents and supplements without counting checks twice', () => {
  const { s, c, create } = setup(),
    t = create()
  commitChat(
    s,
    c,
    prepareChat(s, c, 'lead', '代码门禁'),
    '1. 【后端】修改 | W3 | - | a\n2. 【后端】复核 | W2 | 1 | b',
  )
  const a = t.tasks[0]!,
    b = t.tasks[1]!
  assert.equal(a.mission, b.mission)
  assert.equal(a.unit, '后端')
  assert.equal(b.phase, 'blocked')
  a.phase = 'done'
  assert.equal(missionsOf(t)[0]?.done, 0)
  b.phase = 'done'
  commitChat(s, c, prepareChat(s, c, 'lead', '补充：再跑前端'), '1. 【前端】类型检查 | W2 | P2 | c')
  const [g] = missionsOf(state.parse(s).teams[0]!)
  assert.equal(g?.units.length, 2)
  assert.equal(g?.done, 1)
  assert.match(g!.request, /再跑前端/)
  assert.throws(
    () => applyCommand(s, c, { team: t.id, action: 'acceptMission', mission: g!.id, revision: 0 }),
    /完成/,
  )
})
test('large plans require separate owner confirmation and plan approvals stay scoped', () => {
  const { s, c, create } = setup(),
    t = create('plan')
  commitChat(
    s,
    c,
    prepareChat(s, c, 'lead', '9 个交付物'),
    Array.from({ length: 9 }, (_, i) => i + 1 + '. 【目标' + i + '】步骤 | W2 | - | a').join('\n'),
  )
  const mission = t.tasks[0]!.mission!,
    q = { team: t.id, revision: 0, mission }
  const other = applyCommand(s, c, { action: 'task', team: t.id, sid: 'api', title: '另一主任务' })
  applyCommand(s, c, { action: 'plan', ...q })
  assert.equal(t.tasks.find((x) => x.id === other)!.approved, false)
  assert.equal(next(s, new Set()), undefined)
  assert.throws(() => applyCommand(s, c, { action: 'confirmScope', ...q }, 'lead'), /所有者/)
  applyCommand(s, c, { action: 'confirmScope', ...q })
  assert.equal(next(s, new Set())?.task?.mission, mission)
})
test('rework preserves evidence, resets downstream verification and leaves parallel work alone', () => {
  const { s, c, create } = setup(),
    t = create()
  commitChat(
    s,
    c,
    prepareChat(s, c, 'lead', '门禁'),
    '1. 【后端】修改 | W3 | - | a\n2. 【后端】复核 | W2 | 1 | b\n3. 前端 | W1 | - | c',
  )
  const a = t.tasks[0]!,
    b = t.tasks[1]!
  for (const task of t.tasks) {
    Object.assign(task, {
      attempt: 1,
      run: 'run-' + task.id,
      started: 1,
      proof: 'evidence',
      result: 'artifact',
      phase: 'done',
    })
    record(task, 25)
  }
  const q = { team: t.id, revision: 0, mission: a.mission }
  applyCommand(s, c, { action: 'acceptMission', ...q })
  applyCommand(s, c, { action: 'archiveMission', ...q, flag: true })
  assert.equal(missionsOf(t)[0]?.status, '已归档')
  assert.throws(() => applyCommand(s, c, { action: 'rework', ...q, task: a.id }))
  applyCommand(s, c, { action: 'archiveMission', ...q, flag: false })
  applyCommand(s, c, { action: 'rework', ...q, task: a.id, text: '修正' })
  assert.equal(t.tasks[2]!.phase, 'done')
  assert.equal(a.phase, 'ready')
  assert.equal(b.phase, 'blocked')
  assert.equal(b.result, '')
  assert.equal(b.history?.[0]?.tokens, 25)
  assert.equal(a.history?.[0]?.proof, 'evidence')
  assert.equal(a.history?.[0]?.result, 'artifact')
  assert.equal(missionsOf(t)[0]?.accepted, false)
  assert.match(a.description, /修正/)
})
test('deletion blocks stale, active or referenced groups and keeps unrelated records', () => {
  const { s, c, create } = setup(),
    t = create()
  commitChat(s, c, prepareChat(s, c, 'lead', '主任务'), three)
  const a = t.tasks[0]!,
    q = { team: t.id, mission: a.mission, revision: 0, action: 'deleteMission' as const }
  assert.throws(() => applyCommand(s, c, { ...q, revision: 1 }), /刷新/)
  assert.throws(() => applyCommand(s, c, q, 'lead'), /所有者/)
  a.phase = 'running'
  assert.throws(() => applyCommand(s, c, q), /执行中/)
  a.phase = 'done'
  const other = applyCommand(s, c, { action: 'task', team: t.id, sid: 'api', title: '独立', deps: [a.id] })
  assert.throws(() => applyCommand(s, c, q), /依赖/)
  applyCommand(s, c, { action: 'assign', team: t.id, task: other, deps: [] })
  applyCommand(s, c, { action: 'message', team: t.id, text: '保留' })
  applyCommand(s, c, { action: 'message', team: t.id, sid: 'api', task: a.id, text: '清理' })
  assert.ok(s.jobs.length)
  applyCommand(s, c, q)
  assert.equal(t.members.length, 3)
  assert.deepEqual(
    t.tasks.map((x) => x.id),
    [other],
  )
  assert.equal(t.missions?.length, 1)
  assert.equal(t.waits.length, 0)
  assert.equal(s.jobs.length, 0)
  assert.ok(t.messages.some((m) => m.text === '保留'))
  assert.ok(!t.messages.some((m) => m.text === '清理'))
})
test('legacy rows keep their ids and dependencies until explicitly grouped', () => {
  const { s, c, create } = setup(),
    t = create()
  commitChat(s, c, prepareChat(s, c, 'lead', '主任务'), three)
  const before = t.tasks.map((a) => [a.id, a.deps])
  delete t.missions
  for (const a of t.tasks) delete a.mission
  assert.equal(missionsOf(t)[0]!.id, 'legacy')
  applyCommand(s, c, { action: 'group', team: t.id, task: t.tasks[0]!.id })
  assert.equal(missionsOf(t).length, 2)
  assert.deepEqual(
    t.tasks.map((a) => [a.id, a.deps]),
    before,
  )
})
test('renaming uses DSH root sessions for members and other workspace sessions', async () => {
  const { e, c, create } = setup(),
    t = create()
  c.sessions.push({ ...c.sessions[1]!, id: 'other' })
  const q = { action: 'sessionTitle' as const, team: t.id, workspace: 'web', title: '重命名' }
  await e.command({ ...q, sid: 'api' })
  await e.command({ ...q, sid: 'other' })
  assert.equal((await e.snapshot()).sessions.find((r) => r.id === 'api')!.title, '重命名')
  assert.equal(c.sessions.at(-1)?.title, '重命名')
  await assert.rejects(e.command({ ...q, sid: 'child' }))
  await assert.rejects(e.command({ ...q, sid: 'front' }, 'lead'))
})

test('targeted supplements never silently fall back to a different mission', () => {
  const { s, c, create } = setup(),
    t = create()
  for (const name of ['修正前端', '修正后端'])
    commitChat(s, c, prepareChat(s, c, 'lead', name), '1. 实现 | W2 | - | a')
  const first = t.tasks[0]!
  const text = '补充【' + first.mission!.slice(0, 8) + '】：复核'
  const p = prepareChat(s, c, 'lead', text)
  assert.deepEqual(p.prior, [first.id])
  commitChat(s, c, p, '1. 复核 | W3 | P1 | b')
  assert.equal(t.tasks.at(-1)!.mission, first.mission)
  assert.throws(() => prepareChat(s, c, 'lead', '补充【无效】：复核'), /重新选择/)
})

test('rejecting before execution cancels, returning a delivery preserves the first attempt', () => {
  const { s, c, create } = setup(),
    t = create('plan')
  const team = t.id
  const id = applyCommand(s, c, { action: 'task', team, sid: 'front', title: '提交', review: 'human' })
  const a = t.tasks[0]!
  applyCommand(s, c, { action: 'reject', team, task: id })
  assert.equal(a.phase, 'cancelled')
  assert.equal(next(s, new Set()), undefined)
  assert.equal(a.history, undefined)
  applyCommand(s, c, { action: 'retry', team, task: id })
  Object.assign(a, { attempt: 1, run: 'a', phase: 'review', proof: 'ok', result: 'v1' })
  applyCommand(s, c, { action: 'reject', team, task: id, text: '补齐验收' })
  const [updated] = state.parse(s).teams[0]!.tasks
  assert.equal(updated?.history?.[0]?.result, 'v1')
  assert.equal(updated?.history?.[0]?.proof, 'ok')
  assert.equal(updated?.history?.[0]?.note, '补齐验收')
  assert.equal(updated?.proof, '')
  assert.equal(updated?.result, '')
  assert.equal(updated?.approved, false)
  assert.equal(updated?.phase, 'ready')
})

test('declined chat plans do not wake a model to report the refusal', () => {
  const { s, c, create } = setup(),
    t = create('plan')
  commitChat(s, c, prepareChat(s, c, 'lead', '代码门禁'), three)
  applyCommand(s, c, { action: 'reject', team: t.id, task: t.tasks[0]!.id })
  assert.equal(s.jobs.length, 0)
  assert.deepEqual(t.waits[0]?.ids, [t.tasks[1]!.id])
  assert.equal(t.tasks[2]?.phase, 'blocked')
  applyCommand(s, c, { action: 'reject', team: t.id, task: t.tasks[1]!.id })
  assert.equal(s.jobs.length, 0)
  assert.equal(t.waits.length, 0)
})
