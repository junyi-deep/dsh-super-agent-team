import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fresh, state, type Catalog, type Team } from '../src/shared/schema.ts'
import {
  blockedBy,
  projectPrefix,
  templateStatus,
  usageOf,
  suggestedDecisions,
  usageBreakdown,
  type ProjectAction,
} from '../src/shared/projects.ts'
import { applyProject, assignProject, projectContext, validateProjectGraph } from '../src/host/projects.ts'
import { applyCommand, next } from '../src/host/board.ts'
import { addMission, rootOf, record } from '../src/host/missions.ts'
import { normalizeDesk, runDesk, projectDesk } from '../src/host/desk.ts'
import { prepareChat } from '../src/host/chat.ts'

function fixture() {
  const s = fresh()
  const c: Catalog = {
    workspaces: ['web', 'api'].map((id) => ({ id, title: id, path: '/' + id })),
    providers: [],
    sessions: ['web', 'api', 'other'].map((id) => ({
      id,
      title: id,
      wid: id === 'other' ? 'web' : id,
      provider: 'acp-claude',
      model: 'km',
      running: false,
      pending: 0,
      child: false,
      archived: false,
    })),
  }
  for (const sid of ['web', 'api']) applyCommand(s, c, { action: 'team', sid, workspace: sid, title: sid })
  const web = s.teams[0]!,
    api = s.teams[1]!
  const send = (q: ProjectAction) => applyProject(s, q, c)
  const project = {
    action: 'project',
    revision: 0,
    name: '付款',
    description: '支付回调',
    prefix: 'pay',
    workspaces: ['web', 'api'],
    teams: [web.id],
  } as const
  const addProject = () =>
    send({ ...project, teams: [...project.teams], workspaces: [...project.workspaces] })
  const add = (t: Team, text: string) => rootOf(t, addMission(t, text))
  const step = (t: Team, mid: string) => {
    applyCommand(s, c, { action: 'task', team: t.id, mission: mid, sid: t.leader, title: 'work', flag: true })
    return t.tasks.at(-1)!
  }
  normalizeDesk(s)
  return { s, c, web, api, send, addProject, step, add }
}

test('project defaults follow explicitly bound bots only and keep existing codes stable', () => {
  const { s, c, web, api, send, addProject, add } = fixture()
  const old = add(web, 'Old')
  normalizeDesk(s)
  addProject()
  const project = s.projects!.items[0]!
  assert.equal(projectPrefix(s, web), 'PAY')
  assert.equal(projectPrefix(s, api), undefined)
  const front = add(web, 'Front'),
    back = add(api, 'Back')
  normalizeDesk(s)
  assert.deepEqual([old.code, front.code, back.code], ['SAT-1', 'PAY-1', 'SAT-2'])
  assert.equal(old.project, undefined)
  assert.equal(front.project, project.id)
  assert.equal(back.project, undefined)
  assert.equal(projectDesk({ ...c, data: s }).cards.find((m) => m.mid === front.id)?.project, '付款')
  const act = { ...project, action: 'project' as const, revision: 0, id: undefined }
  assert.throws(() => send(act), /前缀/)
  assert.throws(() => send({ ...act, name: 'other', prefix: 'API' }), /默认项目/)
  assert.throws(() => send({ ...act, name: 'other', prefix: 'SAT' }), /前缀/)
  assert.throws(() => send({ ...act, revision: 8 }), /刷新/)
  assert.throws(() => send({ action: 'removeProject', id: project.id, revision: 0 }), /移出/)
  send({ action: 'organize', mid: front.id, revision: 0, after: [] })
  normalizeDesk(s)
  assert.equal(front.project, undefined)
  assert.equal(front.code, 'PAY-1')
  send({ action: 'removeProject', id: project.id, revision: 0 })
  addProject()
  const later = add(web, 'Later')
  normalizeDesk(s)
  assert.equal(later.code, 'PAY-2')
  assert.deepEqual(state.parse(s).projects, s.projects)
})

test('queued planner waits for acceptance and only receives an explicitly authorized handoff', () => {
  const { s, c, web, api, send, add } = fixture()
  const before = add(api, 'Private request')
  const draft = runDesk(s, c, { action: 'create', tid: web.id, revision: 0, text: 'web task', draft: true })
  const mid = draft.id!
  normalizeDesk(s)
  send({ action: 'organize', revision: 0, mid, after: [{ mid: before.id, summary: 'authorized summary' }] })
  runDesk(s, c, { action: 'start', revision: 0, tid: web.id, mid })
  assert.equal(next(s, new Set()), undefined)
  assert.doesNotMatch(projectContext(s, web, mid, true), /authorized|Private/)
  before.dismissed = true
  assert.match(blockedBy(s, mid), /需处理/)
  assert.equal(next(s, new Set()), undefined)
  before.dismissed = false
  before.accepted = true
  assert.equal(next(s, new Set())?.job?.mid, mid)
  assert.match(projectContext(s, web, mid, true), /authorized summary/)
  assert.doesNotMatch(projectContext(s, web, mid), /Private/)
  s.jobs[0]!.phase = 'sent'
  assert.throws(() => send({ action: 'organize', revision: 0, mid, after: [] }), /执行/)
})

test('step scheduler respects cross-team dependencies, cycles, disband and reopening', () => {
  const { s, web, api, send, add, step } = fixture()
  const a = add(api, 'a'),
    b = add(web, 'b'),
    c = add(web, 'c')
  step(web, c.id)
  const link = (mid: string, dep: string) =>
    send({ action: 'organize', revision: 0, mid, after: [{ mid: dep, summary: '' }] })
  link(b.id, a.id)
  link(c.id, b.id)
  assert.throws(() => link(a.id, c.id), /循环/)
  assert.throws(() => link(c.id, c.id), /循环/)
  assert.throws(() => link(c.id, 'unknown'), /引用/)
  assert.equal(next(s, new Set()), undefined)
  const copy = structuredClone(s)
  copy.teams = [copy.teams[0]!]
  assert.throws(() => validateProjectGraph(copy), /引用/)
  b.accepted = true
  assert.equal(next(s, new Set())?.task?.mission, c.id)
  b.accepted = false
  assert.equal(next(s, new Set()), undefined)
  const other = step(web, b.id)
  other.deps = [web.tasks[0]!.id]
  assert.throws(() => validateProjectGraph(s), /循环/)
})

test('memory scope is explicit, bounded and honored by planning and team execution', () => {
  const { s, c, web, api, send, addProject, add } = fixture()
  addProject()
  const m = add(web, 'UI'),
    a = add(api, 'other')
  normalizeDesk(s)
  for (const [scope, target, text] of [
    ['team', web.id, 'team note'],
    ['bot', web.id, 'private planner'],
    ['project', m.project!, 'project note'],
    ['mission', m.id, 'mission only'],
  ] as const)
    send({ action: 'note', revision: 0, scope, target, text })
  const worker = projectContext(s, web, m.id)
  assert.match(worker, /team note/)
  assert.match(worker, /project note/)
  assert.match(worker, /mission only/)
  assert.doesNotMatch(worker, /private planner/)
  const prompt = prepareChat(s, c, 'web', 'review').prompt
  assert.match(prompt, /private planner/)
  assert.match(prompt, /project note/)
  assert.doesNotMatch(prompt, /mission only/)
  assert.equal(projectContext(s, api, a.id, true), '')
  assert.equal(projectContext(s, api, m.id, true), '')
  const id = s.projects!.notes[0]!.id
  assert.throws(
    () => send({ action: 'note', revision: 0, scope: 'team', target: api.id, id, text: 'moved' }),
    /原范围/,
  )
  send({ action: 'note', revision: 0, scope: 'team', target: web.id, id, text: 'a'.repeat(800) })
  send({ action: 'note', revision: 0, scope: 'team', target: web.id, text: 'b'.repeat(800) })
  assert.throws(
    () => send({ action: 'note', revision: 0, scope: 'team', target: web.id, text: 'too much' }),
    /1600/,
  )
  send({ action: 'forgetNote', revision: 0, id })
  assert.doesNotMatch(projectContext(s, web, m.id), /a{800}/)
  web.missions = []
  validateProjectGraph(s)
  assert.ok(!s.projects?.notes.some((n) => n.scope === 'mission'))
})

test('usage counts observed waiting once, preserves unknown historical duration and filters creation cohorts', () => {
  const { s, web, api, add, step } = fixture()
  const m = add(web, 'review')
  const n = add(api, 'old')
  n.accepted = true
  n.created = 90
  m.created = 100
  const a = step(web, m.id)
  a.phase = 'review'
  a.review = 'human'
  a.attempt = 1
  record(a, 55)
  assignProject(s, api, 110)
  assignProject(s, web, 120)
  assignProject(s, web, 130)
  assert.equal(usageOf(s, web.id, m.id, 0, 145).waitingMs, 25)
  a.phase = 'done'
  m.accepted = true
  assignProject(s, web, 150)
  assignProject(s, web, 160)
  assert.deepEqual(usageOf(s, undefined, undefined, 100), {
    total: 1,
    accepted: 1,
    attempts: 1,
    failed: 0,
    tokens: 55,
    waitingMs: 30,
    averageMs: 50,
  })
  assert.equal(usageOf(s, api.id).averageMs, undefined)
  assert.equal(usageOf(s).total, 2)
  m.accepted = false
  assignProject(s, web, 200)
  assert.equal(usageOf(s, web.id, m.id, 0, 205).waitingMs, 35)
})

test('starter templates do not create sessions, enforce readiness and create a planned team', () => {
  const { s, c, send } = fixture()
  const view = { data: s, ...c }
  const q = { action: 'starter', revision: 0, key: 'research' } as const
  send(q)
  assert.throws(() => send(q), /已存在/)
  assert.equal(s.teams.length, 2)
  const t = s.templates[0]!
  assert.match(templateStatus(view, t, 'api', []), /还缺/)
  assert.match(templateStatus(view, t, 'web', ['web', 'web']), /同一会话/)
  assert.match(templateStatus(view, t, 'web', ['web', 'api']), /不可用/)
  s.paused = ['other']
  const slots = ['web', 'other']
  assert.match(templateStatus(view, t, 'web', slots), /暂缓/)
  s.paused = []
  assert.equal(templateStatus(view, t, 'web', slots), '')
  applyCommand(s, c, {
    action: 'team',
    title: 'research',
    workspace: 'web',
    template: t.id,
    deps: slots,
    mode: 'plan',
  })
  const created = state.parse(s).teams.at(-1)!
  assert.equal(created.leader, 'web')
  assert.equal(created.members[1]?.sid, 'other')
  assert.equal(created.members[1]?.level, 'work')
  assert.equal(created.tasks.length, 0)
  assert.equal(s.jobs.length, 0)
})

test('only current, accepted local decisions can become scoped memory; expiry, undo and edits respect provenance', () => {
  const { web, api, add, s, send } = fixture()
  const m = add(web, '约定：接口返回空数组。')
  m.deliveryVersion = 2
  normalizeDesk(s)
  assert.deepEqual(suggestedDecisions(s, 'team', web.id), [])
  m.accepted = true
  m.acceptedVersion = 2
  const suggestions = suggestedDecisions(s, 'team', web.id)
  assert.equal(suggestions[0]?.text, '约定：接口返回空数组')
  const q = {
    action: 'adopt',
    scope: 'team',
    target: web.id,
    text: suggestions[0]!.text,
    version: 2,
    revision: 0,
    days: 7,
    mid: m.id,
  } as const
  assert.throws(() => send({ ...q, target: api.id }), /来源/)
  assert.throws(() => send({ ...q, version: 1 }), /版本/)
  assert.throws(() => send({ ...q, text: 'API_KEY=example' }), /敏感/)
  send(q)
  const n = s.projects!.notes[0]!
  assert.equal(n.source?.code, m.code)
  assert.equal(n.expires! - n.updated, 7 * 86400000)
  assert.equal(suggestedDecisions(s, 'team', web.id).length, 0)
  assert.match(projectContext(s, web, m.id), /返回空数组/)
  assert.doesNotMatch(projectContext(s, api), /返回空数组/)
  n.expires = 1
  assert.doesNotMatch(projectContext(s, web, m.id), /返回空数组/)
  send({ action: 'undoAdoption', id: n.id, adopted: n.updated, revision: 0 })
  assert.equal(s.projects!.notes.length, 0)
  send(q)
  const n2 = s.projects!.notes[0]!
  const adopted = n2.updated
  send({ action: 'note', id: n2.id, text: '另行修改', scope: 'team', target: web.id, revision: 0 })
  assert.throws(() => send({ action: 'undoAdoption', id: n2.id, revision: 0, adopted }), /编辑/)
  assert.equal(state.parse(s).projects?.notes[0]?.text, '另行修改')
  assert.equal(n2.source, undefined)
  assert.equal(n2.expires, adopted + 7 * 86400000)
  m.accepted = false
  validateProjectGraph(s)
  assert.equal(s.projects!.notes[0]?.text, '另行修改')
  m.external = 'private'
  assert.equal(suggestedDecisions(s, 'bot', web.id).length, 0)
})

test('a recipe reuses approved roles and the explicit acceptance goal only', () => {
  const { web, add, s, send, step } = fixture()
  const m = add(web, 'example')
  const a = step(web, m.id)
  a.phase = 'done'
  web.members[0]!.instructions = 'private-member-data'
  a.proof = 'private-proof'
  normalizeDesk(s)
  const recipe = {
    action: 'recipe',
    revision: 0,
    mid: m.id,
    version: m.deliveryVersion ?? 0,
    name: '我的新模板',
    outcome: '类型检查通过',
  } as const
  assert.throws(() => send(recipe), /终验/)
  m.accepted = true
  send(recipe)
  const t = state.parse(s).templates[0]!
  assert.equal(t.recipe?.code, m.code)
  assert.equal(t.roles[t.leader]!.provider, '')
  assert.match(t.roles[0]!.instructions, /类型检查通过/)
  assert.doesNotMatch(JSON.stringify(t), /private-member-data|private-proof|acp-claude/)
  assert.throws(() => send(recipe), /模板名称/)
})

test('usage separates charged planning, first execution and rework; does not invent missing tokens', () => {
  const { web, add, s, step } = fixture()
  const m = add(web, 'rework')
  const a = step(web, m.id)
  m.planningTokens = 14
  m.planningCount = 1
  a.attempt = 1
  record(a, 15)
  a.attempt = 2
  record(a, 9)
  record(a, 10)
  a.attempt = 3
  record(a)
  assert.deepEqual(usageBreakdown(s, web.id, m.id), {
    plans: 1,
    planTokens: 14,
    first: 15,
    rework: 10,
    reworked: 2,
    unknown: 1,
  })
})
