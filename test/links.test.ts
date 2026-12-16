import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dependencyLayout, memberGraph, memberTopology, rosterLayout } from '../src/client/layout.ts'
import { linkPreview, nodeMessage } from '../src/client/presentation.ts'

const first = { id: 'api', sid: 'codex', phase: 'done', result: 'ready', created: 10, started: 14 } as const
const last = { ...first, id: 'join', sid: 'pi', created: 11 }
const sent = { from: 'codex', to: 'pi', id: 'm1', task: 'api', text: 'message', at: 20, hop: 1 }
const receipt = { ...sent, from: 'system', to: '', text: 'delivered', at: 18 }
test('parallel members connect to the leader without creating prerequisites or message pairs', () => {
  const roster = ['lead', 'codex', 'pi', 'tester']
  const tasks = [first, last].map((item) => ({ ...item, deps: [] }))
  const { nodes, pairs } = memberGraph(tasks, new Set(), roster)
  const entries = memberTopology(nodes.values(), 'lead', roster)
  for (const vertical of [true, false]) {
    const graph = dependencyLayout(entries, vertical)
    assert.equal(graph.edges.length, 3)
    assert.ok(graph.edges.every((e) => e.from === 'session:lead'))
    const axis = vertical ? 'y' : 'x'
    for (const edge of graph.edges)
      assert.ok(graph.positions.get(edge.from)![axis] < graph.positions.get(edge.to)![axis])
  }
  assert.equal(pairs.size, 0)
  assert.ok([...nodes.values(), ...tasks].every((n) => !n.deps.length))
})
test('membership does not reverse a real dependency or connect a vacancy', () => {
  const { nodes, pairs } = memberGraph(
    [
      { ...first, deps: [] },
      { ...last, deps: [first.id] },
      { ...last, id: 'empty', sid: '', deps: [] },
    ],
    new Set(),
  )
  const entries = memberTopology(nodes.values(), 'pi', ['pi', 'codex'])
  assert.deepEqual(
    dependencyLayout(entries, true).edges.map(({ from, to }) => [from, to]),
    [['session:codex', 'session:pi']],
  )
  assert.equal(pairs.get('session:codex')?.get('session:pi')?.length, 1)
})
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

test('member nodes retain every task, reserve four rows and separate missing seats', () => {
  const jobs = Array.from({ length: 6 }, (_, i) => ({
    ...first,
    id: 't' + i,
    deps: i ? ['t' + (i - 1)] : [],
    created: i,
  }))
  const join = { ...last, deps: ['t0', 't4'] }
  const tasks = [...jobs, join, { ...join, id: 'x', sid: '' }, { ...join, id: 'y', sid: '' }]
  const { nodes, pairs } = memberGraph(tasks, new Set(['session:codex']))
  assert.equal(nodes.size, 4)
  const source = nodes.get('session:codex')!
  assert.equal(source.tasks.length, 6)
  assert.equal(source.height, 68 + 3 * 29 + 64)
  assert.equal(source.deps.length, 0)
  assert.equal(pairs.get(source.id)?.get('session:pi')?.length, 2)
  for (const vertical of [true, false]) {
    const graph = dependencyLayout([...nodes.values()], vertical)
    for (const a of nodes.values())
      for (const b of nodes.values()) {
        if (a === b) continue
        const x = graph.positions.get(a.id)!,
          y = graph.positions.get(b.id)!
        assert.ok(Math.abs(x.x - y.x) >= 208 || x.y + a.height <= y.y || y.y + b.height <= x.y)
      }
  }
})
test('node preview selects the latest relevant sent or received message and ignores unrelated tasks', () => {
  const posts = [
    sent,
    { ...sent, from: 'pi', to: 'codex', text: 'answer', at: 25 },
    { ...sent, task: 'other', text: 'old task' },
  ]
  assert.equal(nodeMessage([first], posts).text, 'answer')
  assert.equal(nodeMessage([first], []).text, 'ready')
  assert.equal(nodeMessage([first], [{ ...sent, task: '', from: 'else', to: 'pi' }]).label, '交付')
})

test('curves stay clear of all other cards through tall ranks, long hops and reverse edges', () => {
  for (const vertical of [true, false]) {
    for (const tall of [143, 230, 381]) {
      const tasks = [
        { id: 'short', height: 85, deps: [] },
        { id: 'tall', height: tall, deps: [] },
        { id: 'long', height: 288, deps: [] },
        { id: 'receiver', height: 85, deps: ['long', 'short', 'tall'] },
        { id: 'peer', height: tall, deps: ['short', 'long', 'tall', 'join'] },
        { id: 'join', height: 143, deps: ['receiver', 'short', 'peer', 'tall'] },
      ]
      const graph = dependencyLayout(tasks, vertical)
      const ends = new Set<string>()
      for (const { path, from, to } of graph.edges) {
        const coords = path.slice(1).split(/[ C]+/).map(Number)
        for (const port of [coords.slice(0, 2), coords.slice(-2)]) {
          assert.ok(!ends.has(String(port)), 'separate adjacent endpoints')
          ends.add(String(port))
        }
        for (let j = 0; j + 7 < coords.length; j += 6) {
          for (let i = 0; i <= 100; i++) {
            const t = i / 100,
              u = 1 - t
            const at = (k: number) =>
              u ** 3 * coords[k]! +
              3 * t * u * u * coords[k + 2]! +
              3 * t * t * u * coords[k + 4]! +
              t ** 3 * coords[k + 6]!
            const x = at(j),
              y = at(j + 1)
            for (const node of tasks) {
              if (node.id === from || node.id === to) continue
              const p = graph.positions.get(node.id)!
              assert.ok(
                x <= p.x - 7 || x >= p.x + 208 + 7 || y <= p.y - 7 || y >= p.y + node.height + 7,
                from + ' → ' + to + ' obstructed by ' + node.id,
              )
            }
          }
        }
      }
    }
  }
})

test('the lead and all idle members are visible without creating a task or dependency', () => {
  const roster = ['lead', 'idle', 'codex', 'pi', 'lead']
  const { nodes, pairs } = memberGraph(
    [
      { ...first, deps: [] },
      { ...last, deps: [first.id] },
    ],
    new Set(),
    roster,
  )
  assert.deepEqual(
    [...nodes.values()].map((n) => [n.sid, n.tasks.length]),
    [
      ['lead', 0],
      ['idle', 0],
      ['codex', 1],
      ['pi', 1],
    ],
  )
  assert.deepEqual([...pairs.keys()], ['session:codex'])
  assert.equal(pairs.get('session:codex')?.get('session:pi')?.length, 1)
  const graph = dependencyLayout([...nodes.values()], false)
  assert.equal(graph.positions.size, 4)
  assert.equal(graph.edges.length, 1)
  const withoutTasks = memberGraph([], new Set(), roster)
  assert.equal(withoutTasks.nodes.size, 4)
  assert.equal(withoutTasks.pairs.size, 0)
  assert.equal(nodeMessage([], [{ ...sent, task: '', to: 'lead' }], 'lead').text, sent.text)
  assert.equal(nodeMessage([], [{ ...sent, task: '', to: 'lead' }], 'idle').text, '暂无关联消息')
})

test('a roster with no edges packs expanded nodes without overlap in both directions', () => {
  for (const count of [0, 1, 2, 3, 4, 6, 9, 19]) {
    const nodes = Array.from({ length: count }, (_, i) => ({
      id: 'n' + i,
      height: 85 + (i % 4) * 29 + (i % 2) * 64,
    }))
    for (const vertical of [false, true]) {
      const graph = rosterLayout(nodes, vertical)
      assert.equal(graph.positions.size, count)
      assert.equal(graph.edges.length, 0)
      for (const a of nodes) {
        const p = graph.positions.get(a.id)!
        assert.ok(p.x >= 0 && p.y >= 0 && p.x + 208 <= graph.width && p.y + a.height <= graph.height)
        for (const b of nodes) {
          if (a === b) continue
          const q = graph.positions.get(b.id)!
          assert.ok(Math.abs(q.x - p.x) >= 208 || p.y + a.height <= q.y || q.y + b.height <= p.y)
        }
      }
    }
  }
})
