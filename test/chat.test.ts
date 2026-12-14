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
