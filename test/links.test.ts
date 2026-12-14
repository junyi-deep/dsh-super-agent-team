import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dependencyLayout } from '../src/client/layout.ts'
import { linkPreview } from '../src/client/presentation.ts'

const first = { id: 'api', sid: 'codex', phase: 'done', result: 'ready', created: 10, started: 14 } as const
const last = { ...first, id: 'join', sid: 'pi', created: 11 }
const sent = { from: 'codex', to: 'pi', id: 'm1', task: 'api', text: 'message', at: 20, hop: 1 }
const receipt = { ...sent, from: 'system', to: '', text: 'delivered', at: 18 }
test('link shows latest communication in either direction and rejects unrelated messages', () => {
  const latest = { ...sent, from: 'pi', to: 'codex', at: 21, task: 'join', text: 'reply' }
  const unrelated = [
    { ...latest, to: 'elsewhere', at: 24 },
    { ...sent, task: 'other', at: 26 },
    { ...sent, from: 'other', task: '', at: 29 },
  ]
  const result = linkPreview(first, last, [receipt, sent, latest, ...unrelated])
  assert.equal(result.text, 'reply')
  assert.equal(result.sender, 'pi')
  assert.equal(result.receiver, 'codex')
})
test('a later system receipt never obscures the last message', () => {
  const preview = linkPreview(first, last, [sent, { ...receipt, at: 25 }])
  assert.equal(preview.label, '消息')
  assert.equal(preview.text, sent.text)
})
test('edge distinguishes a dependency result from notifications and stale untagged messages', () => {
  const older = { ...sent, at: 9, task: '' }
  assert.equal(linkPreview(first, last, [older, receipt]).text, 'ready')
  const waiting = { ...first, phase: 'running' as const }
  assert.equal(linkPreview(waiting, last, [older]).text, '暂无关联消息')
  assert.equal(linkPreview(waiting, last, [receipt]).label, '任务动态')
  assert.equal(linkPreview(first, last, [receipt, { ...sent, task: '' }]).label, '消息')
})
test('single rank edges use a single cubic with tangents normal to the card face', () => {
  const tasks = [
    { id: 'first', deps: [] },
    { id: 'parallel', deps: [] },
    { id: 'join', deps: ['first', 'parallel'] },
  ]
  for (const vertical of [false, true]) {
    const { edges } = dependencyLayout(tasks, vertical)
    assert.equal(edges.length, 2)
    for (const { path } of edges) {
      const values = path.slice(1).split(/[ C]+/).map(Number)
      assert.equal(values.length, 8)
      const axis = vertical ? 0 : 1
      assert.equal(values[axis], values[axis + 2])
      assert.equal(values[axis + 4], values[axis + 6])
    }
  }
})
test('edges skipping a layer follow Dagre routing with continuous slopes', () => {
  const tasks = [
    { id: 'a', deps: [] },
    { id: 'b', deps: ['a'] },
    { id: 'c', deps: ['a', 'b'] },
  ]
  for (const vertical of [true, false]) {
    const path = dependencyLayout(tasks, vertical).edges.find((e) => e.from === 'a' && e.to === 'c')!.path
    const coords = path.slice(1).split(/[ C]+/).map(Number)
    assert.ok(coords.length > 8 && coords.every(Number.isFinite))
    for (let i = 6; i + 2 < coords.length; i += 6)
      for (const n of [i, i + 1])
        assert.ok(Math.abs(coords[n - 2]! + coords[n + 2]! - 2 * coords[n]!) < 0.00001)
  }
})
