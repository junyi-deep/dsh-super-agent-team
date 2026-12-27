import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  age,
  botGroups,
  cardBadge,
  elapsed,
  firstTeam,
  presence,
  resultKey,
  scopeDesk,
  timeline,
  type Scope,
} from '../src/client/desk-view.ts'
import type { Card, Desk } from '../src/shared/desk.ts'
import { applyCommand } from '../src/host/board.ts'
import { summarize } from '../src/shared/overview.ts'
import { missionsOf } from '../src/shared/missions.ts'
import { fresh, type Snapshot } from '../src/shared/schema.ts'

function example() {
  const v: Snapshot = {
    sessions: [
      {
        id: 'user',
        wid: 'workspace',
        title: '接口开发',
        provider: 'acp-claude',
        model: 'default',
        pending: 0,
        running: false,
        child: false,
        archived: false,
      },
    ],
    workspaces: [{ id: 'workspace', title: '支付系统', path: '/work' }],
    providers: [],
    data: fresh(),
  }
  const team = applyCommand(v.data, v, {
    action: 'team',
    sid: 'user',
    mode: 'auto',
    workspace: 'workspace',
    title: '研发',
  })
  const bot = {
    tid: team,
    handle: 'pay',
    activity: '',
    reason: '',
    bio: '负责账单',
    accepting: true,
    available: true,
    avatar: '',
  }
  const card: Card = {
    tid: team,
    mid: 'm1',
    code: 'PAY-1',
    title: '支付回调',
    project: '联调',
    status: '运行中',
    group: 'running',
    source: 'DSH',
    at: 1,
    created: 1,
    done: 0,
    total: 2,
    reason: '',
    activity: '',
    pending: false,
    tokens: 0,
  }
  const desk: Desk = {
    revision: 1,
    bots: [bot],
    cards: [
      card,
      {
        ...card,
        at: 2,
        mid: 'm2',
        title: '验收单',
        code: 'PAY-2',
        group: 'done',
        source: '企微',
      },
      { ...card, mid: 'm3', code: 'PAY-3', group: 'archived' },
    ],
    issues: [{ tid: team, mid: '', task: '', sid: 'user', reason: '等待答复', at: 0 }],
  }
  const scope: Scope = { tid: '', source: '', project: '', query: '', mode: 'all' }
  const show = (q: Partial<Scope>) => scopeDesk(summarize(v), desk, { ...scope, ...q })
  return { show, team, v, desk, scope }
}

test('results follow the latest delivery version independently from decisions and archive', () => {
  const { v, desk, scope, team } = example()
  const card = desk.cards[0]!
  card.deliveryVersion = 2
  desk.cards[1]!.deliveryVersion = 1
  desk.cards[2]!.deliveryVersion = 9
  desk.issues.push({ tid: team, mid: card.mid, task: 'a', sid: 'user', reason: '等待确认', at: 1 })
  const read = new Map([[resultKey(card), 1]])
  const view = (filter: Partial<Scope>) => scopeDesk(summarize(v), desk, { ...scope, ...filter }, read)
  assert.equal(view({}).unread, 2)
  assert.equal(view({}).issues.length, 2)
  assert.deepEqual(
    view({ mode: 'results' }).cards.map((c) => c.mid),
    ['m2', 'm1'],
  )
  assert.equal(view({ source: 'DSH' }).unread, 1)
  assert.equal(view({ source: 'DSH' }).newResults.get(team), 2)
  assert.equal(view({ project: '其他' }).unread, 0)
  read.set(resultKey(card), 2)
  assert.equal(view({}).issues.length, 2)
  assert.deepEqual(
    view({ mode: 'results' }).cards.map((c) => c.mid),
    ['m2'],
  )
  assert.equal(view({ mode: 'archive' }).isUnread(desk.cards[2]!), false)
  card.deliveryVersion = 3
  assert.equal(view({ mode: 'results' }).newResults.get(team), 2)
})

test('first run binds a blank root in plan mode without sending or granting membership to another session', () => {
  const { v } = example()
  const s = fresh()
  const root = { ...v.sessions[0]!, blank: true, title: '新会话' }
  const other = { ...root, id: 'other' }
  const board = summarize({
    ...v,
    sessions: [root, other],
    workspaces: [{ ...v.workspaces[0]!, title: 'default-workspace' }],
    data: s,
  })
  const q = firstTeam(board, root.id, s.revision)!
  assert.deepEqual(q, {
    action: 'team',
    sid: root.id,
    workspace: root.wid,
    title: '我的团队',
    mode: 'plan',
    revision: s.revision,
  })
  assert.equal(firstTeam(board, 'missing', 0), undefined)
  assert.equal(firstTeam({ ...board, sessions: [other] }, root.id, 0), undefined)
  assert.equal(firstTeam({ ...board, sessions: [{ ...root, archived: true }] }, root.id, 0), undefined)
  assert.equal(firstTeam({ ...board, sessions: [{ ...root, child: true }] }, root.id, 0), undefined)
  assert.equal(
    firstTeam({ ...board, sessions: [{ ...root, unavailable: 'offline' }] }, root.id, 0),
    undefined,
  )
  applyCommand(s, { ...v, sessions: [root, other] }, q)
  assert.equal(s.teams.length, 1)
  assert.equal(s.teams[0]?.leader, root.id)
  assert.deepEqual(
    s.teams[0]?.members.map((m) => m.sid),
    [root.id],
  )
  assert.equal(s.teams[0]?.tasks.length, 0)
  assert.equal(s.jobs.length, 0)
  assert.equal(firstTeam(summarize({ ...v, data: s }), root.id, 0), undefined)
})

test('a card avoids repeating its section name but keeps blockers and completed counts', () => {
  const { desk } = example()
  const c = desk.cards[0]!
  assert.equal(cardBadge({ ...c, group: 'todo', status: '待办' }, true), '')
  assert.equal(cardBadge({ ...c, group: 'running', status: '执行中' }, false), '')
  assert.equal(cardBadge({ ...c, group: 'done', status: '已完成', done: 2 }, true), '2/2')
  assert.equal(cardBadge({ ...c, group: 'attention', reason: '等待答复' }, true), '等待答复')
})

test('elapsed time cannot turn negative when a host clock is ahead', () => {
  assert.equal(elapsed(1000, 100), '0 秒')
  assert.equal(elapsed(1000, 60000), '59 秒')
  assert.equal(elapsed(1000, 62000), '1 分 1 秒')
  assert.equal(elapsed(1000, 3661000), '1 小时 1 分')
})

test('desk combines Bot aliases, workspaces, projects, source and stable references and keeps historical sources searchable', () => {
  const { show, team } = example()
  const codes = (q: Partial<Scope>) => show(q).cards.map((c) => c.code)
  assert.deepEqual(codes({}), ['PAY-2', 'PAY-1'])
  assert.deepEqual(codes({ query: '@PAY 支付系统 pay-1', project: '联调' }), ['PAY-1'])
  assert.deepEqual(codes({ query: '验收单', source: 'DSH' }), [])
  assert.deepEqual(codes({ source: '企微' }), ['PAY-2'])
  assert.equal(show({ source: '企微' }).cards[0]?.group, 'done')
  assert.deepEqual(codes({ mode: 'archive' }), ['PAY-3'])
  assert.equal(show({ query: '账单' }).directory.length, 1)
  assert.equal(show({}).count.get(team), 1)
  assert.equal(show({ query: 'PAY-1' }).issues.length, 0)
  assert.equal(show({ query: '接口开发' }).issues.length, 1)
})
test('timeline isolates a mission even when one member works on multiple requests', () => {
  const { team, v } = example()
  for (const title of ['回调', '结算'])
    applyCommand(v.data, v, { action: 'task', team, sid: 'user', title, text: title })
  const t = v.data.teams[0]!
  const root = missionsOf(t).find((m) => m.title === '回调')!
  const post = { from: 'user', to: 'system', at: 999, hop: 0 }
  t.messages.push(
    { ...post, id: 'one', task: root.steps[0]!.id, text: '匹配' },
    { ...post, id: 'two', task: t.tasks[1]!.id, text: '其他需求' },
    { ...post, id: 'unknown', task: '', text: '未关联' },
  )
  const events = timeline(
    t,
    root,
    () => undefined,
    () => '',
  )
  assert.ok(events.some((e) => e.text === '匹配'))
  assert.ok(!events.some((e) => e.text === '其他需求' || e.text === '未关联'))
})
test('desk relative labels handle empty or skewed timestamps', () => {
  assert.equal(age(0), '')
  assert.equal(age(100, 1), '刚刚')
  assert.equal(age(100, 60100), '1 分钟前')
  assert.equal(age(100, 3600100), '1 小时前')
})

test('the Bot rail keeps the workspace visible while filtering the main pane, and searches separately', () => {
  const { show, team } = example()
  const view = show({ query: 'empty result' })
  assert.equal(view.cards.length, 0)
  assert.equal(botGroups(view, '@PAY 支付系统 账单')[0]?.teams[0]?.id, team)
  assert.equal(botGroups(view, 'unknown').length, 0)
  const row = view.teams[0]!
  const bot = view.bots.get(team)!
  assert.equal(presence(row, bot).state, 'ready')
  assert.equal(presence(row, bot, false, '待批准计划').state, 'waiting')
  assert.equal(presence(row, bot, true, '待批准计划').state, 'busy')
  assert.equal(presence(row, { ...bot, activity: '等待答复' }, true).state, 'waiting')
  assert.equal(presence(row, { ...bot, accepting: false }).state, 'away')
  assert.equal(presence({ ...row, paused: true }, bot, true).state, 'away')
})

test('the Bot directory follows the native session title across reloads without renaming the team goal', () => {
  const { show, team, v } = example()
  const lead = v.sessions[0]!
  assert.equal(show({}).teams[0]?.name, lead.title)
  lead.title = '发布负责人'
  assert.equal(botGroups(show({}), '发布负责人')[0]?.teams[0]?.id, team)
  assert.equal(botGroups(show({}), '研发')[0]?.teams[0]?.name, '发布负责人')
  assert.equal(v.data.teams[0]?.name, '研发')
  lead.wid = 'elsewhere'
  assert.equal(show({}).teams[0]?.name, '研发')
})
