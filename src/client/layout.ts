import { Graph, layout, type Point } from '@dagrejs/dagre'
import type { Task } from '../shared/schema.ts'

export const card = { width: 224, height: 128 }
export function dependencyLayout(tasks: Pick<Task, 'id' | 'deps'>[], vertical: boolean, compact = false) {
  const g = new Graph()
  g.setGraph({
    rankdir: vertical ? 'TB' : 'LR',
    ranksep: vertical ? 46 : 70,
    nodesep: compact ? 14 : 28,
    marginx: 18,
    marginy: 18,
  })
  for (const task of tasks) g.setNode(task.id, { ...card, height: compact ? 92 : card.height })
  for (const task of tasks) for (const dep of task.deps) if (g.hasNode(dep)) g.setEdge(dep, task.id, {})
  if (!tasks.length) return { width: 1, height: 1, edges: [], positions: new Map<string, Point>() }
  layout(g)
  const positions = new Map(
    tasks.map((a) => {
      const p = g.node(a.id)
      return [a.id, { x: p.x - card.width / 2, y: p.y - (compact ? 92 : card.height) / 2 }]
    }),
  )
  const edges: { from: string; to: string; path: string }[] = g.edges().map((e: { v: string; w: string }) => {
    const pts: Point[] = g.edge(e).points
    const path = pts
      .map(({ x, y }, i) => {
        const prev = pts[i - 1]
        if (!prev) return 'M' + x + ' ' + y
        const h = (x + prev.x) / 2,
          v = (y + prev.y) / 2
        return vertical
          ? 'C' + prev.x + ' ' + v + ' ' + x + ' ' + v + ' ' + x + ' ' + y
          : 'C' + h + ' ' + prev.y + ' ' + h + ' ' + y + ' ' + x + ' ' + y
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
