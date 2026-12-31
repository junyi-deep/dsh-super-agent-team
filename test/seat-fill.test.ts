import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyCommand, findTeam, next } from '../src/host/board.ts'
import { projectDesk } from '../src/host/desk.ts'
import { Engine } from '../src/host/engine.ts'
import type { Host } from '../src/host/runtime.ts'
import { overview, summarize } from '../src/shared/overview.ts'
import {
  command,
  fresh,
  state,
  type Catalog,
  type Command,
  type Row,
  type Team,
} from '../src/shared/schema.ts'
import { vacancies, seatProvider } from '../src/shared/seats.ts'

function row(id: string, options: Partial<Row> = {}): Row {
  return {
    id,
    wid: 'web',
    title: id,
    provider: 'native',
    model: 'model',
    pending: 0,
    running: false,
    archived: false,
    child: false,
    ...options,
  }
}

function fixture(roles: string[] = [], mode: Team['mode'] = 'auto') {
  const catalog: Catalog = {
    sessions: [row('lead', { provider: 'acp-claude' })],
    providers: [
      { id: 'acp-claude', name: 'Claude Code' },
      { id: 'native', name: 'DSH' },
    ],
    workspaces: ['web', 'server'].map((id) => ({ id, title: id, path: '/' + id })),
  }
  const initial = fresh()
  const team = applyCommand(initial, catalog, {
    action: 'team',
    title: 'test',
    sid: 'lead',
    workspace: 'web',
    mode,
  })
  const t = findTeam(initial, team)
  if (roles.length) {
    // Older setup-only teams did not persist a separate roster.
    t.chatAt = 100
    t.messages.push({
      id: 'receipt',
      at: t.chatAt,
      from: 'system',
      to: 'user',
      task: '',
      hop: 0,
      text:
        '现有 1 名成员，本轮未派发任务。待补齐 ' +
        roles.join('、') +
        '。请在成员列表添加，或重发指令并注明「缺员自动补齐」。',
    })
  }
  const created: Command[] = []
  const host: Host = {
    catalog: async () => catalog,
    defaultModel: () => ({ provider: 'native', model: 'model' }),
    models: async () => ['model'],
    resolveSelection: (_provider, models) => models[0],
    create: async (q) => {
      created.push(q)
      const id = 'new-' + created.length
      catalog.sessions.push(
        row(id, { provider: q.provider, wid: q.workspace, title: q.title, model: q.model }),
      )
      return id
    },
    history: async () => assert.fail('filling a vacancy must not read session history'),
    send: async () => assert.fail('filling a vacancy must not send a message'),
    children: async () => [],
  }
  let disk = initial
  const e = new Engine(host, initial, async (s) => {
    disk = state.parse(JSON.parse(JSON.stringify(s)))
  })
  const saved = () => findTeam(disk, team)
  const act = (request: Command, actor?: string) => e.command(command.parse({ ...request, team }), actor)
  const fill = (seats = vacancies(saved()), selected?: Row) =>
    act({
      action: 'fillSeats',
      seats,
      sid: selected?.id,
      workspace: selected?.wid,
    })
  const task = (title: string, deps: string[] = []) =>
    applyCommand(initial, catalog, { action: 'task', title, role: '前端', provider: 'dsh', team, deps })
  async function checkMissing(expected: boolean) {
    const snapshot = await e.snapshot()
    const summary = overview.parse(summarize(snapshot)).teams[0]!
    assert.equal(summary.reason === '待补员', expected)
    assert.deepEqual(summary.vacancies ?? [], vacancies(saved()))
    assert.equal(
      projectDesk(snapshot).issues.some((issue) => issue.reason === '待补员'),
      expected,
    )
  }
  return { e, host, t, team, act, fill, task, catalog, created, saved, disk: () => disk, checkMissing }
}

test('legacy setup vacancies survive later messages, resolve together, and stay resolved after restart', async () => {
  const { e, host, act, fill, created, saved, disk, checkMissing } = fixture(['dsh:前端', 'dsh:后端'])
  await checkMissing(true)
  await act({ action: 'message', text: '进度同步' })
  await checkMissing(true)
  assert.deepEqual(
    vacancies(saved()).map((s) => s.role),
    ['前端', '后端'],
  )
  assert.equal((await fill()).ok, true)
  assert.deepEqual(
    created.map((q) => [q.role, q.workspace, q.provider]),
    [
      ['前端', 'web', 'native'],
      ['后端', 'web', 'native'],
    ],
  )
  assert.equal(saved().tasks.length, 0)
  assert.equal(disk().jobs.length, 0)
  assert.deepEqual(
    saved().members.map((m) => m.sid),
    ['lead', 'new-1', 'new-2'],
  )
  assert.match(saved().messages[0]!.text, /待补齐/)
  await checkMissing(false)
  await e.close()
  const restarted = new Engine(host, structuredClone(disk()), async () => {})
  await restarted.start()
  assert.deepEqual(vacancies((await restarted.snapshot()).data.teams[0]!), [])
  await restarted.close()
})

test('only a matching setup receipt counts, never chat text, task notices or a superseded receipt', async () => {
  const { t } = fixture(['dsh:后端'])
  const receipt = t.messages[0]!
  for (const patch of [
    { from: 'lead' },
    { from: 'user' },
    { to: 'lead' },
    { at: 99 },
    { task: 'a' },
    { text: '待补齐 dsh:后端。' },
  ]) {
    assert.deepEqual(vacancies({ ...t, messages: [{ ...receipt, ...patch }] }), [])
  }
  assert.deepEqual(vacancies({ ...t, openRoles: [] }), [])
})

test('a new setup persists two same-name roles on different kernels and provides a usable result action', async () => {
  const { e, team, fill, created, saved, checkMissing } = fixture()
  const plan = await e.prepare('lead', '只编队：不要新建会话，DSH 和 Claude 各一名开发')
  const id = await e.complete(plan, {
    status: 'completed',
    tokens: 3,
    proof: '',
    text: '1. 客户端 | +dsh:开发 | - | 客户端开发\n2. 服务端 | +claude:开发 | - | 服务端开发',
  })
  assert.equal(id, team)
  assert.equal(created.length, 0)
  assert.deepEqual(saved().openRoles, [
    { role: '开发', engine: 'dsh' },
    { role: '开发', engine: 'claude' },
  ])
  const notice = e.planResult(id, plan)
  assert.equal(notice.ok, false)
  assert.deepEqual(notice.vacancies, vacancies(saved()))
  assert.equal((await fill(notice.vacancies)).ok, true)
  assert.deepEqual(
    created.map((q) => q.provider),
    ['native', 'acp-claude'],
  )
  assert.equal(e.planResult(id, plan).ok, true)
  assert.doesNotMatch(e.planResult(id, plan).note, /待补齐/)
  await checkMissing(false)
})

test('full teams and unavailable providers do not create sessions or fall back to the leader', async () => {
  const { t, fill, catalog, created, checkMissing } = fixture(['opencode:审核'])
  assert.equal((await fill()).ok, false)
  catalog.providers.push({ id: 'acp-opencode', name: 'OpenCode' })
  t.limits.members = 1
  assert.equal((await fill()).ok, false)
  assert.equal(created.length, 0)
  await checkMissing(true)
  t.limits.members = 2
  assert.equal((await fill()).ok, true)
  assert.deepEqual(
    created.map((q) => q.provider),
    ['acp-opencode'],
  )
  await checkMissing(false)
})

test('a partial failure keeps successful seats, and retry cannot create a duplicate', async () => {
  const { host, created, fill, saved, checkMissing } = fixture(['dsh:前端', 'dsh:后端'])
  const initial = vacancies(saved())
  const create = host.create
  host.create = async (q) => {
    if (q.role === '前端') throw Error('模型不可用')
    return create(q)
  }
  const result = await fill(initial)
  assert.equal(result.ok, false)
  assert.match(result.note, /前端/)
  assert.deepEqual(vacancies(saved()), [initial[0]])
  await checkMissing(true)
  host.create = create
  await assert.rejects(fill(initial), /变化|刷新/)
  assert.equal((await fill()).ok, true)
  assert.deepEqual(
    created.map((q) => q.role),
    ['后端', '前端'],
  )
  await checkMissing(false)
})

test('only an owner can resolve a current, unique seat, and parallel clicks create one session', async () => {
  const { saved, act, fill, created, host } = fixture(['dsh:前端'])
  const seats = vacancies(saved())
  await assert.rejects(act({ action: 'fillSeats', seats }, 'lead'), /用户/)
  await assert.rejects(fill([...seats, ...seats]), /重复/)
  await assert.rejects(fill([{ ...seats[0]!, roster: 99 }]), /变化|刷新/)
  await assert.rejects(fill([{ ...seats[0]!, engine: 'claude' }]), /变化|刷新/)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const create = host.create
  host.create = async (q) => {
    entered.resolve()
    await release.promise
    return create(q)
  }
  const first = fill(seats)
  await entered.promise
  try {
    await assert.rejects(fill(seats), /正在处理/)
  } finally {
    release.resolve()
  }
  assert.equal((await first).ok, true)
  await assert.rejects(fill(seats), /变化|刷新/)
  assert.equal(created.length, 1)
})

test('existing sessions are checked against the live root, kernel, workspace, availability and queue', async () => {
  const { saved, act, fill, created, catalog, checkMissing } = fixture(['dsh:前端', 'dsh:后端'])
  const seats = vacancies(saved())
  const chosen = row('backend', { wid: 'server' })
  catalog.sessions.push(chosen)
  await assert.rejects(fill(seats, chosen), /一个角色/)
  const select = () => fill(seats.slice(1), chosen)
  for (const patch of [
    { child: true },
    { archived: true },
    { running: true },
    { pending: 1 },
    { unavailable: 'offline' },
    { wid: 'web' },
    { provider: 'acp-claude' },
  ]) {
    catalog.sessions[1] = { ...chosen, ...patch }
    assert.equal((await select()).ok, false)
  }
  catalog.sessions[1] = chosen
  await act({ action: 'queue', flag: true, sid: chosen.id })
  assert.equal((await select()).ok, false)
  await act({ action: 'queue', flag: false, sid: chosen.id })
  assert.equal((await select()).ok, true)
  assert.equal((await fill(undefined, chosen)).ok, false)
  assert.equal(created.length, 0)
  assert.deepEqual(
    saved().members.map((m) => [m.sid, m.wid, m.level]),
    [
      ['lead', 'web', 'manage'],
      ['backend', 'server', 'work'],
    ],
  )
  assert.deepEqual(vacancies(saved()), [seats[0]])
  await checkMissing(true)
})

test('manual membership clears only a matching work role and later removal does not revive an old receipt', async () => {
  const { act, catalog, checkMissing } = fixture(['dsh:后端'])
  catalog.sessions.push(row('read'), row('wrong', { provider: 'acp-claude' }))
  await act({ action: 'member', sid: 'wrong', role: '后端', level: 'work' })
  await act({ action: 'member', sid: 'read', role: '后端', level: 'read' })
  await checkMissing(true)
  await act({ action: 'member', sid: 'read', level: 'work' })
  await checkMissing(false)
  await act({ action: 'remove', sid: 'read' })
  await checkMissing(false)
})

test('one matching worker resolves grouped tasks and a roster gap without approving a collaborative plan', async () => {
  const { t, task, saved, disk, created, fill, checkMissing } = fixture(['dsh:前端'], 'plan')
  const first = task('页面')
  const second = task('联调', [first])
  assert.deepEqual(vacancies(t), [{ role: '前端', engine: 'dsh', roster: 100, tasks: [first, second] }])
  await checkMissing(true)
  assert.equal((await fill()).ok, true)
  assert.equal(created.length, 1)
  assert.deepEqual(
    saved().tasks.map((a) => [a.sid, a.phase, a.approved, a.vacancy]),
    [
      ['new-1', 'ready', false, undefined],
      ['new-1', 'blocked', false, undefined],
    ],
  )
  assert.equal(next(disk(), new Set()), undefined)
  await checkMissing(false)
})

test('an existing worker is reused, and a stale click cannot assign an additional task', async () => {
  const { act, task, fill, saved, catalog, created, checkMissing } = fixture()
  task('页面')
  const earlier = vacancies(saved())
  task('表单')
  await assert.rejects(fill(earlier), /变化|刷新/)
  catalog.sessions.push(row('ui'))
  await act({ action: 'member', sid: 'ui', role: '前端', level: 'work' })
  assert.equal((await fill()).ok, true)
  assert.equal(created.length, 0)
  assert.deepEqual(
    saved().tasks.map((a) => a.sid),
    ['ui', 'ui'],
  )
  await checkMissing(false)
})

test('refusing or closing a mission withdraws its vacancy from actions, overview and desk', async () => {
  for (const flag of ['reject', 'archived', 'accepted', 'dismissed', 'cancelRequested'] as const) {
    const { act, t, task, fill, created, checkMissing } = fixture()
    const id = task('页面')
    const before = vacancies(t)
    await checkMissing(true)
    if (flag === 'reject') await act({ action: 'reject', task: id })
    else t.missions![0]![flag] = true
    await checkMissing(false)
    await assert.rejects(fill(before), /变化|刷新/)
    assert.equal(created.length, 0)
  }
})

test('a cancellation during creation does not attach a stale worker, assign work or silently retry', async () => {
  const { host, act, saved, task, fill, created, checkMissing } = fixture()
  const id = task('页面')
  const create = host.create
  host.create = async (q) => {
    const sid = await create(q)
    await act({ action: 'reject', task: id })
    return sid
  }
  const result = await fill()
  assert.equal(result.ok, false)
  assert.match(result.note, /保留/)
  assert.equal(created.length, 1)
  assert.equal(saved().members.length, 1)
  assert.equal(saved().tasks[0]!.phase, 'cancelled')
  await checkMissing(false)
})

test('a missing Bridge account never silently moves a seat to the remaining account', async () => {
  const { act, fill, created, catalog, saved, e } = fixture(['codex:审核'])
  const work = { id: 'acp-work', name: 'Work', engine: 'codex' as const }
  const personal = { id: 'acp-personal', name: 'Personal', engine: 'codex' as const }
  catalog.providers.push(personal, work)
  assert.equal((await act({ action: 'memberProvider', provider: work.id })).ok, true)
  catalog.providers.pop()
  assert.equal(saved().memberProviderEngine, 'codex')
  assert.equal(seatProvider('codex', catalog.providers, saved()), undefined)
  assert.equal(seatProvider('claude', catalog.providers, saved()), 'acp-claude')
  const request = '只编队：缺员自动补齐，Codex 审核'
  assert.deepEqual((await e.prepare('lead', request)).routes, [])
  assert.equal((await fill()).ok, false)
  assert.equal(created.length, 0)
  assert.equal(saved().memberProvider, work.id)
  catalog.providers.push(work)
  assert.equal(seatProvider('codex', catalog.providers, saved()), work.id)
  assert.deepEqual(
    (await e.prepare('lead', request)).routes.map((r) => r.provider),
    [work.id],
  )
  assert.equal((await act({ action: 'memberProvider' })).ok, true)
  assert.equal(saved().memberProviderEngine, undefined)
  assert.equal(seatProvider('codex', catalog.providers, saved()), undefined)
  assert.deepEqual((await e.prepare('lead', request)).routes, [])
  catalog.providers.pop()
  assert.deepEqual(
    (await e.prepare('lead', request)).routes.map((r) => r.provider),
    [personal.id],
  )
})

test('account choice is explicit for ambiguous, relabeled or legacy disconnected profiles', () => {
  const personal = { id: 'acp-personal', name: 'Personal', engine: 'codex' as const }
  const work = { id: 'acp-work', name: 'Work', engine: 'codex' as const }
  const old = { memberProvider: work.id }
  const current = { ...old, memberProviderEngine: 'codex' as const }
  const renamed = { ...work, engine: 'claude' as const }
  const native = { id: 'native', name: 'Native' }
  assert.equal(seatProvider('codex', [personal, work]), undefined)
  assert.equal(seatProvider('codex', [personal], old), undefined)
  assert.equal(seatProvider('dsh', [personal, native], old), native.id)
  assert.equal(seatProvider('codex', [personal, { ...work, unavailable: 'offline' }], current), undefined)
  assert.equal(seatProvider('codex', [personal, renamed], current), undefined)
  assert.equal(seatProvider('claude', [personal, renamed], current), undefined)
  assert.equal(seatProvider('codex', [personal, work], old), work.id)
})
