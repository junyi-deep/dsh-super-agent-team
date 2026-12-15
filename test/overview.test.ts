import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyCommand } from '../src/host/board.ts'
import { type Row, type Snapshot, fresh } from '../src/shared/schema.ts'
import { summarize, filterOverview, overview } from '../src/shared/overview.ts'
import { agentModelLabel } from '../src/client/kernels.ts'

function sample() {
  const root: Row = {
    id: 'lead',
    wid: 'ui',
    provider: 'acp-claude',
    title: '登录联调',
    model: 'default',
    running: false,
    pending: 0,
    archived: false,
    child: false,
  }
  const c: Snapshot = {
    sessions: [
      root,
      { ...root, id: 'dev', provider: 'acp-opencode', title: '开发' },
      { ...root, id: 'archived', archived: true },
      { ...root, id: 'child', child: true },
      { ...root, id: 'other', wid: '' },
    ],
    workspaces: [{ id: 'ui', title: '体验验收', path: '/ui' }],
    data: fresh(),
    providers: [],
  }
  const team = applyCommand(c.data, c, {
    action: 'team',
    title: '登录',
    mode: 'auto',
    workspace: 'ui',
    sid: 'lead',
    text: 'never serialize this goal',
  })
  applyCommand(c.data, c, {
    action: 'member',
    team,
    sid: 'dev',
    level: 'work',
    instructions: 'private instructions',
  })
  return { c, team }
}

test('overview is limited to workspace roots and searchable without transcripts or instructions', () => {
  const { c, team } = sample()
  applyCommand(c.data, c, { action: 'message', team, text: 'private note' })
  const result = overview.parse(summarize(c))
  assert.equal(result.sessions.length, 2)
  assert.doesNotMatch(JSON.stringify(result), /private|serialize/)
  assert.equal(result.teams[0]?.total, 0)
  assert.equal(result.teams[0]?.attention, 0)
  assert.equal(filterOverview(result, '体验 claude').sessions[0]?.id, 'lead')
  assert.equal(filterOverview(result, 'OpenCode 开发').teams[0]?.id, team)
  assert.equal(filterOverview(result, 'invalid').teams.length, 0)
})
test('pending requests surface first, stale members are never a navigation target', () => {
  const { c, team } = sample()
  applyCommand(c.data, c, { action: 'team', title: '待命', mode: 'auto', workspace: 'ui', sid: 'dev' })
  c.sessions[0]!.pending = 1
  assert.equal(filterOverview(summarize(c), '').teams[0]?.id, team)
  c.sessions[0]!.archived = true
  const view = filterOverview(summarize(c), '')
  assert.equal(view.teams[0]?.reason, '主会话不可用')
  assert.equal(view.byId.has('lead'), false)
})
test('ACP native selection has a readable label independent of the advertised model list', () => {
  assert.equal(agentModelLabel('acp-opencode', 'dsh-acp:current-config'), '跟随 Agent 设置')
  assert.equal(agentModelLabel('acp-pi', 'dsh-acp:agent-managed'), '由 Agent 管理')
  assert.equal(agentModelLabel('dsh', 'dsh-acp:current-config'), undefined)
})

test('blank rows use DSH labels for search and preserve explicit user titles', () => {
  const { c } = sample()
  c.workspaces[0]!.title = 'default-workspace'
  const row = c.sessions[0]!
  row.blank = true
  row.title = '会话 lead'
  assert.equal(filterOverview(summarize(c), '默认工作区 新会话').sessions[0]?.id, row.id)
  row.title = '准备联调'
  assert.equal(summarize(c).sessions[0]?.title, '准备联调')
})
