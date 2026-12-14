import { Graph, layout, type Point } from '@dagrejs/dagre'
import type { Task } from '../shared/schema.ts'

export const card = { width: 208, height: 68 }
export function dependencyLayout(
  tasks: (Pick<Task, 'id' | 'deps'> & { height?: number })[],
  vertical: boolean,
) {
  const g = new Graph()
  g.setGraph({
    rankdir: vertical ? 'TB' : 'LR',
    ranksep: vertical ? 40 : 72,
    nodesep: 14,
    marginx: 18,
    marginy: 18,
  })
  for (const task of tasks) g.setNode(task.id, { ...card, height: task.height ?? card.height })
  for (const task of tasks) for (const dep of task.deps) if (g.hasNode(dep)) g.setEdge(dep, task.id, {})
  if (!tasks.length) return { width: 1, height: 1, edges: [], positions: new Map<string, Point>() }
  layout(g)
  const positions = new Map(
    tasks.map((a) => {
      const p = g.node(a.id)
      return [a.id, { x: p.x - card.width / 2, y: p.y - p.height / 2 }]
    }),
  )
  const edges: { from: string; to: string; path: string }[] = g.edges().map((e: { v: string; w: string }) => {
    // Enter each card perpendicular to its side. Dagre's intermediate rank
    // points matter on long edges only. Give each knot one shared tangent.
    const route: Point[] = g.edge(e).points
    const source = g.node(e.v),
      dest = g.node(e.w)
    const direction = (vertical ? dest.y < source.y : dest.x < source.x) ? -1 : 1
    const start = vertical
      ? { x: source.x, y: source.y + (direction * source.height) / 2 }
      : { x: source.x + (direction * source.width) / 2, y: source.y }
    const inset = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))
    const entry = vertical
      ? {
          x: dest.x + inset((route.at(-2)!.x - dest.x) * 0.36, card.width / 2 - 16),
          y: dest.y - (direction * dest.height) / 2,
        }
      : {
          x: dest.x - (direction * dest.width) / 2,
          y: dest.y + inset((route.at(-2)!.y - dest.y) * 0.38, dest.height / 2 - 12),
        }
    const points = [start, ...(route.length > 3 ? route.slice(1, -1) : []), entry]
    const tangents = points.map((p, i) => {
      const before = points[i - 1],
        after = points[i + 1]
      if (before && after) return { x: (after.x - before.x) / 6, y: (after.y - before.y) / 6 }
      const other = (before ?? after)!
      return vertical
        ? { x: 0, y: direction * Math.abs(other.y - p.y) * 0.48 }
        : { x: direction * Math.abs(other.x - p.x) * 0.48, y: 0 }
    })
    const path = points
      .map(({ x, y }, i) => {
        const prev = points[i - 1]
        if (!prev) return 'M' + x + ' ' + y
        const a = tangents[i - 1]!,
          b = tangents[i]!
        return 'C' + [prev.x + a.x, prev.y + a.y, x - b.x, y - b.y, x, y].join(' ')
      })
      .join(' ')
    return { from: e.v, to: e.w, path }
  })
  return { width: g.graph().width as number, height: g.graph().height as number, positions, edges }
}

// Keep unfinished branches in view when a later round starts, and include
// every ancestor needed to understand the remaining dependency edges.
export function roundTasks<T extends Pick<Task, 'id' | 'deps' | 'created' | 'phase'>>(
  tasks: T[],
  since?: number,
) {
  if (!since) return tasks
  const rows = new Map(tasks.map((t) => [t.id, t]))
  const include = new Set(
    tasks.filter((t) => t.created >= since || !['done', 'cancelled'].includes(t.phase)).map((t) => t.id),
  )
  for (const id of include) for (const dep of rows.get(id)?.deps ?? []) include.add(dep)
  return include.size ? tasks.filter((t) => include.has(t.id)) : tasks
}

type Work = Pick<Task, 'id' | 'deps' | 'sid' | 'created' | 'phase'>
export function memberGraph<T extends Work>(tasks: T[], expanded: ReadonlySet<string>) {
  const nodes = new Map<string, { id: string; tasks: T[]; deps: string[]; height: number }>()
  const key = (t: T) => (t.sid ? 'session:' + t.sid : 'vacancy:' + t.id)
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const pairs = new Map<string, Map<string, { source: T; target: T }[]>>()
  for (const task of tasks) {
    const id = key(task)
    let group = nodes.get(id)
    if (!group) {
      group = { id, tasks: [], deps: [], height: card.height }
      nodes.set(id, group)
    }
    group.tasks.push(task)
    group.height = card.height + Math.min(3, group.tasks.length - 1) * 29 + (expanded.has(id) ? 64 : 0)
    for (const dep of task.deps) {
      const source = byId.get(dep)
      if (!source || key(source) === id) continue
      const from = key(source)
      if (!group.deps.includes(from)) group.deps.push(from)
      if (!pairs.has(from)) pairs.set(from, new Map())
      const links = pairs.get(from)!
      if (!links.has(id)) links.set(id, [])
      links.get(id)!.push({ source, target: task })
    }
  }
  for (const group of nodes.values()) {
    group.tasks.sort((a, b) => rank(a) - rank(b) || b.created - a.created)
  }
  return { nodes, pairs }
}
function rank(t: Work) {
  return ['waiting', 'review', 'unknown'].includes(t.phase)
    ? 0
    : t.phase === 'running'
      ? 1
      : ['done', 'cancelled'].includes(t.phase)
        ? 3
        : 2
}
