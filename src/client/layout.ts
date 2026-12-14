import { Graph, layout, type Point } from '@dagrejs/dagre'
import type { Task } from '../shared/schema.ts'

export const card = { width: 208, height: 68 }
export function dependencyLayout(tasks: Pick<Task, 'id' | 'deps'>[], vertical: boolean) {
  const g = new Graph()
  g.setGraph({
    rankdir: vertical ? 'TB' : 'LR',
    ranksep: vertical ? 40 : 72,
    nodesep: 14,
    marginx: 18,
    marginy: 18,
  })
  for (const task of tasks) g.setNode(task.id, { ...card })
  for (const task of tasks) for (const dep of task.deps) if (g.hasNode(dep)) g.setEdge(dep, task.id, {})
  if (!tasks.length) return { width: 1, height: 1, edges: [], positions: new Map<string, Point>() }
  layout(g)
  const positions = new Map(
    tasks.map((a) => {
      const p = g.node(a.id)
      return [a.id, { x: p.x - card.width / 2, y: p.y - card.height / 2 }]
    }),
  )
  const edges: { from: string; to: string; path: string }[] = g.edges().map((e: { v: string; w: string }) => {
    // Enter each card perpendicular to its side. Dagre's intermediate rank
    // points matter on long edges only. Give each knot one shared tangent.
    const route: Point[] = g.edge(e).points
    const source = g.node(e.v),
      dest = g.node(e.w)
    const start = vertical
      ? { x: source.x, y: source.y + card.height / 2 }
      : { x: source.x + card.width / 2, y: source.y }
    const inset = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))
    const entry = vertical
      ? {
          x: dest.x + inset((route.at(-2)!.x - dest.x) * 0.36, card.width / 2 - 16),
          y: dest.y - card.height / 2,
        }
      : {
          x: dest.x - card.width / 2,
          y: dest.y + inset((route.at(-2)!.y - dest.y) * 0.38, card.height / 2 - 12),
        }
    const points = [start, ...(route.length > 3 ? route.slice(1, -1) : []), entry]
    const tangents = points.map((p, i) => {
      const before = points[i - 1],
        after = points[i + 1]
      if (before && after) return { x: (after.x - before.x) / 6, y: (after.y - before.y) / 6 }
      const other = (before ?? after)!
      return vertical
        ? { x: 0, y: Math.abs(other.y - p.y) * 0.48 }
        : { x: Math.abs(other.x - p.x) * 0.48, y: 0 }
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
