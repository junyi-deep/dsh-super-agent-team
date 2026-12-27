import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activeTeam,
  defaultTeamFill,
  directory,
  sessionSuffixes,
  teamDraft,
} from '../src/client/team-flow.ts'
import { defaults, type Member, type Row, type Team } from '../src/shared/schema.ts'

function row(id: string, title: string, wid = 'front', provider = 'acp-claude'): Row {
  return {
    id,
    title,
    wid,
    provider,
    model: 'kimi-for-coding',
    running: false,
    pending: 0,
    archived: false,
    child: false,
  }
}
function member(sid: string, role = '前端'): Member {
  return {
    sid,
    role,
    wid: 'front',
    level: 'work',
    instructions: '',
    depth: 0,
    provider: 'acp-claude',
    model: '',
  }
}
function team(id: string, leader: string, chatAt: number, members: Member[] = []): Team {
  return {
    id,
    name: id,
    wid: 'front',
    leader,
    chatAt,
    members: [member(leader), ...members],
    goal: '',
    mode: 'auto',
    paused: false,
    tasks: [],
    limits: defaults,
    used: 0,
    waits: [],
    messages: [],
  }
}
test('a solo session does not default to another team in the workspace', () => {
  const visible = [team('other', 'lead', 1, [member('worker')])]
  assert.equal(activeTeam(visible, 'solo'), undefined)
  assert.equal(activeTeam(visible, 'worker')?.id, 'other')
  assert.equal(activeTeam(visible, 'worker', ''), undefined)
  assert.equal(activeTeam(visible, 'worker', 'unknown')?.id, 'other')
  assert.equal(activeTeam(visible, 'solo', 'inaccessible'), undefined)
  assert.equal(activeTeam(visible, 'solo', 'other')?.id, 'other')
})
test('an overview jump selects the intended team and the latest led team beats incidental membership', () => {
  const visible = [team('worker', 'other', 99, [member('me')]), team('old', 'me', 1), team('new', 'me', 2)]
  assert.equal(activeTeam(visible, 'me')?.id, 'new')
  assert.equal(activeTeam(visible, 'me', '')?.id, 'new')
  assert.equal(activeTeam(visible, 'me', 'old')?.id, 'old')
  assert.equal(activeTeam(visible, 'me', 'worker')?.id, 'worker')
  assert.equal(activeTeam(visible, 'me', 'removed')?.id, 'new')
})
test('draft intent and opt-ins are independent, including when supplementing a mission', () => {
  assert.equal(defaultTeamFill(), true)
  assert.equal(defaultTeamFill({ mode: 'auto' }), true)
  assert.equal(defaultTeamFill({ mode: 'plan' }), false)
  assert.equal(defaultTeamFill({ mode: 'manual' }), false)
  assert.equal(teamDraft(), '编队并执行：')
  assert.equal(
    teamDraft(undefined, { history: 'claude', reuse: true, fill: true }),
    '编队并执行：复用历史 Claude Code 会话，缺员自动补齐，',
  )
  assert.equal(teamDraft(undefined, { history: 'claude' }), '编队并执行：')
  assert.equal(teamDraft('联调', { only: true }), '只编队：【联调】')
  assert.equal(teamDraft('校验', { fill: true }), '编队并执行：【校验】缺员自动补齐，')
  assert.equal(teamDraft('校验', { fill: false }), '编队并执行：【校验】不新建会话，')
  assert.equal(
    teamDraft(undefined, { only: true, reuse: true, fill: false }),
    '只编队：复用历史会话，不新建会话，',
  )
  assert.equal(teamDraft(undefined, { only: true, reuse: true }), '只编队：复用历史会话，')
  assert.equal(
    teamDraft('校验', { reuse: true, fill: true }, '123456789'),
    '编排：【校验】补充【12345678】：',
  )
})
test('search covers roles, title, model, kernel and workspaces without importing archived or child sessions', () => {
  const members = [member('me', '审查'), member('missing', '旧成员')]
  const sessions = [
    row('me', '需求'),
    row('a', '会员回归'),
    row('b', '接口', 'back'),
    row('c', '接口', 'back', 'acp-opencode'),
    { ...row('d', '接口', 'back'), child: true },
    { ...row('e', '接口'), archived: true },
  ]
  const lookup = (q: string) =>
    directory(members, sessions, 'front', (id) => (id === 'front' ? '网页' : '服务端'), q)
  assert.deepEqual(lookup('').members, members)
  assert.deepEqual(
    lookup('').local.map((r) => r.id),
    ['a'],
  )
  assert.equal(lookup(' ').other.length, 0)
  assert.deepEqual(
    lookup('服务端 Claude 接口').other.map((r) => r.id),
    ['b'],
  )
  assert.deepEqual(
    lookup('OpenCode kimi').other.map((r) => r.id),
    ['c'],
  )
  assert.deepEqual(
    lookup('审查').members.map((m) => m.sid),
    ['me'],
  )
  assert.deepEqual(
    lookup('旧成员').members.map((m) => m.sid),
    ['missing'],
  )
  assert.deepEqual(lookup('接口').local, [])
})

test('manual references distinguish live same-workspace duplicates while preserving original names', () => {
  const rows = [
    row('id-12345678', '联调'),
    row('id-87654321', '联调'),
    row('external', '联调', 'api'),
    { ...row('archived', '联调', 'api'), archived: true },
    { ...row('child', '联调', 'api'), child: true },
  ]
  assert.deepEqual(
    [...sessionSuffixes(rows)],
    [
      ['id-12345678', '12345678'],
      ['id-87654321', '87654321'],
    ],
  )
  assert.equal(rows[0]?.title, '联调')
})
