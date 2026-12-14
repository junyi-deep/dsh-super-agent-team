import { test } from 'node:test'
import assert from 'node:assert/strict'
import { participant, status, roleLabel } from '../src/client/presentation.ts'
test('dependency choices and cards respect approval before scheduling status', () => {
  for (const phase of ['ready', 'blocked'] as const)
    assert.equal(status({ phase, approved: false }), '待批准')
  assert.equal(status({ phase: 'blocked', approved: true }), '等待依赖')
  assert.equal(status({ phase: 'cancelled', approved: false }), '已取消')
})
test('shared role labels retain the selected session across workspaces', () => {
  const members = ['api', 'front'].map((sid) => ({ sid, wid: sid, role: '执行者' }))
  const label = (id: string, title?: string) =>
    participant(
      id,
      members,
      (x) => ({ title: title || x }),
      (w) => w,
    )
  assert.equal(label('api'), 'api')
  assert.equal(label('front', '检查'), '检查 · front')
  members.push({ ...members[0]!, sid: 'second' })
  assert.equal(label('second', '检查'), '检查 · api · second')
  assert.equal(label('system'), '调度器')
})

test('role labels omit duplicated session names without hiding distinct roles', () => {
  assert.equal(roleLabel('SAT-Codex', 'SAT-Codex'), 'SAT-Codex')
  assert.equal(roleLabel('API', 'API · backend'), 'API · backend')
  assert.equal(roleLabel('评审', 'SAT-Codex'), '评审 · SAT-Codex')
})
