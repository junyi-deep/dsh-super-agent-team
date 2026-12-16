import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatGoal, continuationNotice, failedPlanNotice, prepareChat } from '../src/host/chat.ts'
import { readTurn } from '../src/host/runtime.ts'
import { applyCommand, findTeam, next } from '../src/host/board.ts'
import { Engine } from '../src/host/engine.ts'
import { fresh, type Row, type Catalog, type Command } from '../src/shared/schema.ts'
import { teamDraft } from '../src/client/team-flow.ts'

const owner = { kind: 'user', principal: { kind: 'owner' } }
const out = (text: string) => ({ status: 'completed' as const, tokens: 9, text, proof: '' })
function row(id: string, extra: Partial<Row> = {}): Row {
  return {
    id,
    title: id,
    wid: 'web',
    model: 'claude-m',
    provider: 'acp-claude',
    pending: 0,
    archived: false,
    running: false,
    child: false,
    ...extra,
  }
}
function setup(native?: { provider: string; model: string }) {
  const s = fresh()
  const c: Catalog = {
    sessions: [row('lead'), row('前端'), row('review', { provider: 'acp-pi' })],
    providers: [
      { id: 'acp-claude', name: 'Claude Code' },
      { id: 'acp-pi', name: 'Pi' },
    ],
    workspaces: [{ id: 'web', title: 'Web', path: '/web' }],
  }
  const created: Command[] = []
  const sent: string[] = []
  const catalogs: Record<string, string[]> = {
    'acp-claude': ['claude-m'],
    'acp-pi': ['pi-a', 'pi-b'],
    'kimi-coding': ['k3', 'kimi-for-coding'],
  }
  const e = new Engine(
    {
      catalog: async () => c,
      ...(native ? { defaultModel: () => native } : {}),
      models: async (provider) => catalogs[provider] ?? (native?.provider === provider ? [native.model] : []),
      create: async (q) => {
        created.push(q)
        const id = 'new-' + created.length
        c.sessions.push(row(id, { title: q.title, provider: q.provider, model: q.model }))
        return id
      },
      children: async () => [],
      history: async () => {
        throw Error('must not expose old transcripts')
      },
      send: async (sid) => {
        sent.push(sid)
        return undefined
      },
    },
    s,
    async () => {},
  )
  const prepare = (input: string) => e.prepare('lead', chatGoal(owner, input)!)
  return { s, c, e, created, sent, prepare }
}

const request =
  '只编队：leader(1个，本会话)，前端开发（2个，claude code 内核），后端开发（1个，claude code 内核），测试（1个，DSH内核）'
const roster = out(
  [
    '| 角色 | 执行会话 | 依赖 | 职责 |',
    '| --- | --- | --- | --- |',
    '| 1. 前端开发一 | +claude:前端开发一 | - | 前端页面与交互开发 |',
    '| 2. 前端开发二 | +claude:前端开发二 | - | 前端组件与样式开发 |',
    '| 3. 后端开发 | +claude:后端开发 | - | 后端接口与逻辑开发 |',
    '| 4. 测试 | +dsh:测试 | - | 测试执行与质量验证 |',
  ].join('\n'),
)

test('Claude auth failure offers only an editable draft, never grants a continuation authority', async () => {
  for (const [code, hint] of [
    ['ACP_CLAUDE_SIGN_IN_REQUIRED', /未发送/],
    ['ACP_AUTH_REQUIRED', /登录/],
    ['ACP_RECOVERY_REQUIRED', /重新连接原会话/],
  ] as const) {
    const { e, created, sent, prepare } = setup()
    const plan = await prepare(request)
    const failed = readTurn(
      [
        { type: 'user/message', data: { id: 'm' } },
        { type: 'turn/end', data: { reason: { kind: 'error', error: { code, message: 'private' } } } },
      ] as unknown as Parameters<typeof readTurn>[0],
      'm',
    )
    assert.doesNotMatch(failed.text, /private/)
    await assert.rejects(e.complete(plan, failed), hint)
    const notice = failedPlanNotice(plan, failed, request)
    assert.match(notice.note, hint)
    assert.equal(continuationNotice(notice, '你好'), null)
    assert.equal(continuationNotice(failedPlanNotice(plan, failed), 'continue'), null)
    for (const text of ['continue', '继续']) {
      assert.equal(chatGoal(owner, text), undefined)
      const followup = continuationNotice(notice, text)!
      assert.match(followup.note, /未重新编队/)
      assert.equal(followup.retryDraft, request)
    }
    assert.equal((await e.snapshot()).data.teams.length, 0)
    const retry = await prepare(notice.retryDraft!)
    const id = await e.complete(retry, roster)
    assert.match(e.planResult(id, retry).note, /现有 1 名成员.*待补齐.*缺员自动补齐/)
    assert.equal(created.length + sent.length, 0)
  }
})

test('explicit setup fills three Claude seats and only a configured native DSH seat', async () => {
  for (const native of [undefined, { provider: 'account', model: 'native' }]) {
    const { e, created, sent, prepare } = setup(native)
    const plan = await prepare(request.replace('只编队：', '只编队：缺员自动补齐，'))
    const id = await e.complete(plan, roster)
    const result = e.planResult(id, plan)
    const team = findTeam((await e.snapshot()).data, id)
    assert.equal(team.members.length, native ? 5 : 4)
    assert.equal(result.ok, !!native)
    if (!native) assert.match(result.note, /待补齐 dsh:测试.*DSH 模型/)
    assert.deepEqual(
      created.map((q) => q.provider),
      ['acp-claude', 'acp-claude', 'acp-claude', ...(native ? ['account'] : [])],
    )
    assert.equal(team.tasks.length + sent.length, 0)
  }
})

test('a Claude default can fill a native tester from the sole DSH provider, including an existing team', async () => {
  const { e, created, c, prepare, sent } = setup({ provider: 'acp-claude', model: 'claude-m' })
  const plan = await prepare(request.replace('只编队：', '只编队：缺员自动补齐，'))
  const id = await e.complete(plan, roster)
  assert.equal(created.length, 3)
  c.providers.push({ id: 'acp-custom', name: 'Custom' }, { id: 'kimi-coding', name: 'Kimi' })
  const fill = await prepare('只编队：缺员自动补齐，保留现有成员，只增加 1 名 DSH 内核测试')
  assert.equal(fill.tid, id)
  await e.complete(fill, out('1. 测试 | +dsh:测试 | - | 测试'))
  assert.equal(created.length, 4)
  assert.equal(created[3]?.provider, 'kimi-coding')
  assert.equal(created[3]?.model, 'k3')
  assert.equal(findTeam((await e.snapshot()).data, id).members.length, 5)
  assert.equal(sent.length, 0)
  assert.equal((await prepare('只编队：DSH 测试')).routes.length, 0)
  c.providers.push({ id: 'other', name: 'Other' })
  assert.equal((await prepare('只编队：缺员自动补齐，DSH 测试')).routes.length, 0)
})

test('only deliberate owner requests enter formation, including natural setup-only phrasing', async () => {
  const { prepare } = setup()
  for (const msg of [
    '请帮我仅组队，不执行',
    '只初始化编队，先不派发任务',
    '组建一个团队，暂不派单',
    '自动编队',
    '编队并执行：仅组队，不要派发',
    '只编队：组建开发团队',
  ]) {
    assert.ok(chatGoal(owner, msg), msg)
    assert.equal((await prepare(msg)).setupOnly, true, msg)
  }
  for (const msg of [
    '编队并执行：制定测试方案',
    '自动编队并且派发任务',
    '请编队的同时继续派发任务',
    '编排：执行登录联调',
  ]) {
    assert.ok(chatGoal(owner, msg), msg)
    assert.equal((await prepare(msg)).setupOnly, false, msg)
  }
  for (const msg of [
    '只使用 Claude Code 帮我看一下代码',
    '编队功能怎么用？',
    '自动编队页面卡顿',
    '介绍组队',
    '> 组队：自动补齐',
    '不用编队',
    '组队模式有问题',
  ]) {
    assert.equal(chatGoal(owner, msg), undefined, msg)
  }
  assert.equal(chatGoal({ kind: 'user', principal: { kind: 'guest' } }, '自动编队'), undefined)
  assert.equal(chatGoal({ kind: 'super-agent-team' }, '只编队：缺员自动补齐'), undefined)
  await assert.rejects(prepare(teamDraft(undefined, { reuse: true, fill: true })), /补充/)
})
test('Claude lead reuses only opted-in local idle unique roots, fills the gap and does not dispatch', async () => {
  const { s, c, e, created, sent, prepare } = setup()
  s.paused.push('paused')
  c.sessions.push(
    row('archived', { archived: true }),
    row('blank', { blank: true }),
    row('other', { wid: 'api' }),
    row('child', { child: true }),
    row('dup'),
    row('dup2', { title: 'dup' }),
    row('paused'),
    row('busy', { running: true }),
    row('wait', { pending: 1 }),
  )
  const p = await prepare('搜索存量历史的 Claude Code 会话，复用会话自动编队，自动补充缺失的')
  assert.equal(p.setupOnly, true)
  assert.deepEqual(
    p.candidates.map((r) => r.sid),
    ['lead', '前端'],
  )
  const id = await e.complete(p, out('1. 前端 | W2 | - | 页面开发\n2. 后端 | +claude:后端 | - | 接口开发'))
  await e.tick()
  const data = (await e.snapshot()).data
  const t = findTeam(data, id)
  assert.deepEqual(
    t.members.map((m) => m.sid),
    ['lead', '前端', 'new-1'],
  )
  assert.equal(t.leader, 'lead')
  assert.equal(created[0]?.provider, 'acp-claude')
  assert.equal(created[0]?.model, 'claude-m')
  assert.ok(t.chatAt)
  assert.equal(t.goal, '')
  assert.equal(
    t.tasks.length + (t.missions?.length ?? 0) + t.waits.length + data.jobs.length + sent.length,
    0,
  )
  assert.match(t.messages.at(-1)!.text, /未派发/)
  const later = await prepare('编排：开发接口')
  assert.equal(later.tid, id)
  assert.equal(later.candidates[2]?.role, '后端')
  await e.complete(later, out('1. 实现 | W3 | - | 接口'))
  assert.equal((await e.snapshot()).data.teams[0]!.goal, '开发接口')
  assert.equal(next((await e.snapshot()).data, new Set())?.member.sid, 'new-1')
})
test('execute can use an existing team, reuse a named session and allocate one new session per role', async () => {
  const { e, s, c, created, prepare } = setup()
  const team = applyCommand(s, c, {
    action: 'team',
    workspace: 'web',
    title: '联调方案',
    sid: 'lead',
    mode: 'plan',
  })
  const p = await prepare(teamDraft('联调方案', { reuse: true, fill: true }) + '前端实现，Pi 复核')
  assert.equal(p.tid, team)
  assert.equal(p.setupOnly, false)
  await e.complete(
    p,
    out(
      [
        '```md',
        '1. **页面** ｜ **W2** ｜ — ｜ 实现',
        '2) 验证 | +pi:检查 | 1 | 测试',
        '3. 复核 | +pi:检查 | 2 | 再验',
        '```',
      ].join('\n'),
    ),
  )
  const data = (await e.snapshot()).data,
    t = findTeam(data, team)
  assert.equal(created.length, 1)
  assert.equal(created[0]?.model, 'dsh-acp:current-config')
  assert.deepEqual(
    t.tasks.map((a) => a.sid),
    ['前端', 'new-1', 'new-1'],
  )
  assert.deepEqual(t.tasks[2]!.deps, [t.tasks[1]!.id])
  assert.equal(next(data, new Set()), undefined)
  assert.equal(t.members.length, 3)
})
test('no new grants by implication, by model output or by negated instructions', async () => {
  for (const goal of [
    '实现一个新建会话按钮',
    '不要复用历史会话，缺人也不要新建',
    '不要自动补齐，只保留负责人',
    '修复自动补齐成员功能',
    '实现复用历史会话功能',
    '缺员时先别自行创建会话',
    '检查例子“编队，复用历史会话，缺员自动补齐，@前端 负责”',
    '检查文案 "示例，复用历史会话，缺员自动补齐，@前端 负责"',
    "检查文案 '示例，复用历史会话，缺员自动补齐，@前端 负责'",
    '复用历史会话按钮无效，修复问题',
    '缺员自动补齐功能失效，修复问题',
    '自动补齐成员功能失效，修复问题',
    '核查记录\n```\n复用历史会话，缺员自动补齐，@前端 接口\n```',
    '阅读这段引用\n> 复用历史会话，缺员自动补齐，@前端 页面',
  ]) {
    const { s, c } = setup()
    const p = prepareChat(s, c, 'lead', goal)
    assert.equal(p.routes.length, 0, goal)
    assert.equal(p.candidates.length, 1, goal)
  }
  const { e, created, prepare } = setup()
  const p = await prepare('只编队：缺员自动补齐，需要 Claude Code 成员')
  await e.complete(p, out('1. 测试 | +pi:检查 | - | 测试'))
  assert.equal(created.length, 0)
  const t = (await e.snapshot()).data.teams[0]!
  assert.equal(t.tasks.length, 0)
  assert.match(t.messages.at(-1)!.text, /待补齐/)
})
test('setup-only clauses override execution drafts with optional team and permissions', async () => {
  for (const request of ['仅组队', '先只编队', '请先不要实际执行任务']) {
    const { s, c, e, prepare, sent } = setup()
    const team = applyCommand(s, c, {
      action: 'team',
      workspace: 'web',
      title: '联调',
      sid: 'lead',
      mode: 'auto',
    })
    const p = await prepare(teamDraft('联调', { reuse: true, fill: true }) + request + '，前端一人')
    assert.equal(p.setupOnly, true, request)
    await e.complete(p, out('1. 前端 | W2 | - | 页面开发'))
    await e.tick()
    const data = (await e.snapshot()).data
    const t = findTeam(data, team)
    assert.equal(t.members.length, 2)
    assert.equal(
      t.tasks.length + (t.missions?.length ?? 0) + t.waits.length + data.jobs.length + sent.length,
      0,
    )
  }
})

test('excluded sessions and kernels stay out of explicit, history and team candidates', async () => {
  const { s, c, e, prepare, created } = setup()
  const ids = async (goal: string) => (await prepare('编排：' + goal)).candidates.map((r) => r.sid)
  assert.deepEqual(await ids('不要使用 @前端 ，只让主控做'), ['lead'])
  assert.deepEqual(await ids('复用历史会话，排除 @前端 ，安排复核'), ['lead', 'review'])
  assert.deepEqual(await ids('复用历史会话，@review 复核，不要用 Pi'), ['lead', '前端'])
  assert.deepEqual(await ids('复用历史会话，@review 复核，排除 @前端 和 @review'), ['lead'])
  assert.deepEqual(await ids('复用历史会话，不要使用 Codex、Pi'), ['lead', '前端'])
  const team = applyCommand(s, c, {
    action: 'team',
    workspace: 'web',
    title: '联调',
    sid: 'lead',
    mode: 'auto',
  })
  for (const sid of ['review', '前端']) applyCommand(s, c, { action: 'member', team, sid })
  assert.deepEqual(await ids('不要让 @前端 参与，只需复核'), ['lead', 'review'])
  const p = await prepare('编队并执行：缺员自动补齐，不要用 Pi，排除 @前端 ，编写页面')
  assert.deepEqual(
    p.candidates.map((w) => w.sid),
    ['lead'],
  )
  assert.deepEqual(
    p.routes.map((r) => r.provider),
    ['acp-claude'],
  )
  await assert.rejects(e.complete(p, out('1. 检查 | W2 | - | 复核')), /执行者无效/)
  await assert.rejects(e.complete(p, out('1. 检查 | +pi:检查 | - | 复核')), /排除/)
  const stale = await prepare('编队并执行：缺员自动补齐，排除 @测试 ，编写页面')
  c.sessions[2]!.title = '测试'
  await assert.rejects(
    e.complete(stale, out('1. 页面 | +claude:设计 | - | 草稿\n2. 检查 | W2 | 1 | 复核')),
    /排除/,
  )
  assert.equal(created.length, 0)
  assert.equal(findTeam((await e.snapshot()).data, team).tasks.length, 0)
})
test('all rows, dependencies and capacity are checked before creating native sessions; failure is visible', async () => {
  for (const reply of [
    '1. 设计 | +claude:设计 | - | 设计\n2. 测试 | W1 | 2 | bad',
    '1. 设计 | +claude:设计 | - | 设计\n附加内容',
    '1. 设计 | +claude:设计 | - | 设计\n2. 实现 | +claude:实现 | 1 | 实现',
  ]) {
    const { s, prepare, e, created } = setup()
    s.limits.members = 2
    const p = await prepare('编队并执行：缺员自动补齐，完成设计')
    await assert.rejects(e.complete(p, out(reply)))
    assert.equal(created.length, 0)
    const [t] = (await e.snapshot()).data.teams
    assert.match(t!.messages.at(-1)!.text, /未派发/)
    assert.equal(t!.tasks.length, 0)
  }
})
test('a renamed, ambiguous, newly busy or re-authorized historical row is never imported', async () => {
  for (const update of [
    (c: Catalog) => {
      c.sessions[1]!.title = '更改'
    },
    (c: Catalog) => c.sessions.push(row('dup', { title: '前端' })),
    (c: Catalog) => {
      c.sessions[1]!.running = true
    },
    (c: Catalog) => {
      c.sessions[1]!.provider = 'acp-pi'
    },
  ]) {
    const { prepare, e, c, created } = setup()
    const p = await prepare('只编队：复用历史会话，缺员自动补齐，需要前端与后端')
    update(c)
    await assert.rejects(e.complete(p, out('1. 前端 | W2 | - | 前端\n2. 后端 | +claude:后端 | - | 后端')))
    assert.equal(created.length, 0)
    assert.equal((await e.snapshot()).data.teams[0]!.members.length, 1)
  }
})

test('explicitly named fresh workers can execute immediately even without any local history', async () => {
  const { e, c, prepare, created } = setup()
  c.sessions.length = 1
  const p = await prepare('编队并执行：新建 Claude Code 会话负责接口开发')
  assert.equal(p.candidates.length, 1)
  await e.complete(p, out('1. 写接口 | +claude:后端 | - | 实现 API'))
  const data = (await e.snapshot()).data
  assert.equal(created.length, 1)
  assert.equal(next(data, new Set())?.member.sid, 'new-1')
  assert.equal(data.teams[0]!.waits.length, 1)
})

test('role-first shorthand cannot turn ordinary solo usage or questions into team grants', async () => {
  const { prepare } = setup()
  for (const text of [
    '用 Claude Code 实现自动编队功能',
    'Claude Code 和 Pi 协作是什么体验',
    '如何用 Claude Code 和 OpenCode 一起联调？',
  ]) {
    assert.equal(chatGoal(owner, text), undefined, text)
  }
  const p = await prepare('请让 Claude Code 和 OpenCode 一起完成联调，缺员自动补齐')
  assert.equal(p.setupOnly, false)
  assert.deepEqual(
    p.routes.map((x) => x.provider),
    ['acp-claude', 'acp-opencode'],
  )
  assert.equal((await prepare('请让 Claude Code 和 Pi 组队，不派单')).setupOnly, true)
})

test('matching local roles win over a duplicate vacancy outside the initial history window', async () => {
  const { e, c, prepare, created } = setup()
  c.sessions.push(...Array.from({ length: 48 }, (_, i) => row('old' + i)), row('测试服务'))
  const p = await prepare(teamDraft(undefined, { only: true, reuse: true, fill: true }) + '需要测试服务')
  assert.equal(p.candidates.length, 33)
  assert.equal(p.candidates[1]?.title, '测试服务')
  await e.complete(p, out('1. 测试服务 | +claude:测试服务 | - | 独立测试'))
  assert.equal(created.length, 0)
  const t = (await e.snapshot()).data.teams[0]!
  assert.equal(t.members[1]!.sid, '测试服务')
  assert.equal(t.name, 'lead 团队')
})

test('an unavailable route never silently falls back to the lead or another model', async () => {
  const { e, created, prepare } = setup()
  const p = await prepare('编队并执行：缺员自动补齐，OpenCode 独立检查，不要使用 Pi')
  assert.deepEqual(
    p.routes.map((x) => x.provider),
    ['acp-opencode'],
  )
  await e.complete(p, out('1. 检查 | +opencode:检查 | - | 独立检查'))
  const data = (await e.snapshot()).data
  assert.equal(data.teams[0]!.tasks[0]!.vacancy?.engine, 'opencode')
  assert.equal(created.length, 0)
  assert.equal(next(data, new Set()), undefined)
})
test('filtered reuse draft strips control words from the title and scopes both history and requested creation', async () => {
  const { prepare, c, e } = setup()
  c.sessions.push(row('other', { provider: 'acp-opencode' }))
  const p = await prepare('只编队：复用历史 Claude Code 会话，缺员自动补齐，客户端和 Pi 审核')
  assert.deepEqual(
    p.candidates.map((w) => w.sid),
    ['lead', '前端'],
  )
  assert.deepEqual(
    p.routes.map((w) => w.provider),
    ['acp-claude', 'acp-pi'],
  )
  const id = await e.complete(p, out('1. 前端 | W2 | 无 | 接口\n2. QA | +pi:QA | - | 审核'))
  const t = findTeam((await e.snapshot()).data, id)
  assert.equal(t.name, 'lead 团队')
  assert.equal(t.members.length, 3)
  await assert.rejects(prepare('只编队：复用历史 Claude Code 会话，缺员自动补齐，'), /补充/)
})

test('setup titles use the actual lead name or compact roles, never the command', async () => {
  for (const [lead, expected] of [
    ['登录联调', '登录联调 团队'],
    ['登录团队', '登录团队'],
    ['会话 f8a1101d', '接口评审 · 页面开发 团队'],
    ['新会话', '接口评审 · 页面开发 团队'],
    ['复用历史 Claude Code 会话，缺员自动补齐。使用 @历史接口评', '接口评审 · 页面开发 团队'],
  ] as const) {
    const { c, e, prepare } = setup()
    c.sessions[0]!.title = lead
    c.sessions[1]!.title = '历史接口评审'
    const p = await prepare(
      '只编队：复用历史 Claude Code 会话，缺员自动补齐。使用 @历史接口评审 和一个前端，不执行',
    )
    assert.equal(p.request, '使用 @历史接口评审 和一个前端，不执行')
    const id = await e.complete(
      p,
      out('1. 接口评审 | W2 | - | 核对接口\n2. 页面开发 | +claude:页面开发 | - | 开发页面'),
    )
    const t = findTeam((await e.snapshot()).data, id)
    assert.equal(t.name, expected)
    const next = await prepare(teamDraft(t.name) + '联调')
    assert.equal(next.tid, id)
  }
})

test('native Markdown plans show the session title and still commit by validated candidate id', async () => {
  const { prepare, e, sent } = setup()
  const p = await prepare('只编队：让 @前端 负责页面')
  const id = await e.complete(
    p,
    out(
      '| 角色 | 执行会话 | 依赖 | 职责 |\n| --- | :--- | ---: | --- |\n| 1. 前端 | W2 · 前端 | - | 页面开发 |',
    ),
  )
  const team = findTeam((await e.snapshot()).data, id)
  assert.equal(team.members.length, 2)
  assert.equal(team.tasks.length, 0)
  assert.deepEqual(sent, [])
  assert.match(e.planResult(id, p).note, /2 名成员/)
  const next = await prepare('编队并执行：验收页面')
  const header = '| 步骤 | 执行会话 | 依赖 | 验收要求 |\n| --- | --- | --- | --- |\n'
  await assert.rejects(e.complete(next, out(header + '| 1. 验收 | W2 · lead | - | 验收 |')), /会话名称/)
  assert.equal(findTeam((await e.snapshot()).data, id).tasks.length, 0)
  await e.complete(next, out(header + '| 1. 验收 | W2 · 前端 | - | 验收 |'))
  assert.equal(findTeam((await e.snapshot()).data, id).tasks[0]?.sid, '前端')
  assert.match(e.planResult(id, next).note, /1 步/)
})
