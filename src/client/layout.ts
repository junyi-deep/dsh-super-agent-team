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
    ranksep: vertical ? 80 : 100,
    edgesep: 24,
    nodesep: 18,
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
  // Work in rank coordinates. A bend is safe only in the open strip between
  // entire ranks, including taller siblings and expanded message previews.
  const along = vertical ? 'y' : 'x',
    across = vertical ? 'x' : 'y'
  const depth = vertical ? 'height' : 'width',
    breadth = vertical ? 'width' : 'height'
  const ranks = new Map<number, { half: number; occupied: [number, number][] }>()
  for (const task of tasks) {
    const n = g.node(task.id)
    const rank = ranks.get(n[along]) ?? { half: 0, occupied: [] }
    rank.half = Math.max(rank.half, n[depth] / 2)
    rank.occupied.push([n[across] - n[breadth] / 2 - 8, n[across] + n[breadth] / 2 + 8])
    ranks.set(n[along], rank)
  }
  const layers = [...ranks.keys()].sort((a, b) => a - b)
  const edges: { v: string; w: string }[] = g.edges()
  // Assign distinct ports on each face, ordered by the opposite endpoint.
  const faces = new Map<string, { index: number; position: number }[]>()
  const ports: number[] = []
  for (const [i, edge] of edges.entries()) {
    for (const [id, other, index] of [
      [edge.v, edge.w, i * 2],
      [edge.w, edge.v, i * 2 + 1],
    ] as const) {
      const forward = g.node(other)[along] > g.node(id)[along]
      const face = (forward ? '+' : '-') + id
      if (!faces.has(face)) faces.set(face, [])
      faces.get(face)!.push({ index, position: g.node(other)[across] })
    }
  }
  for (const [face, group] of faces) {
    const node = g.node(face.slice(1))
    group.sort((a, b) => a.position - b.position)
    const spacing = Math.min(vertical ? 26 : 20, (node[breadth] - 32) / Math.max(1, group.length - 1))
    group.forEach(({ index }, i) => {
      ports[index] = node[across] + (i - (group.length - 1) / 2) * spacing
    })
  }
  const paths = edges.map(({ v, w }, index) => {
    const src = g.node(v),
      dst = g.node(w)
    const sign = dst[along] > src[along] ? 1 : -1
    const route: Point[] = g.edge({ v, w }).points
    const points: { p: number; q: number }[] = []
    function add(p: number, q: number) {
      if (points.at(-1)?.p !== p) points.push({ p, q })
    }
    const start = ports[index * 2]!,
      end = ports[index * 2 + 1]!
    add(src[along] + (sign * src[depth]) / 2, start)
    add(src[along] + sign * ranks.get(src[along])!.half, start)
    for (const center of sign > 0 ? layers : layers.slice().reverse()) {
      if ((center - src[along]) * sign <= 0 || (dst[along] - center) * sign <= 0) continue
      const rank = ranks.get(center)!
      // Follow the lane Dagre reserved for this long edge. Clamp to the
      // nearest free channel when rank rounding places it too close to a card.
      const nearest = route.reduce((a, b) =>
        Math.abs(b[along] - center) < Math.abs(a[along] - center) ? b : a,
      )
      let lane = nearest[across]
      for (const [lo, hi] of rank.occupied) if (lane > lo && lane < hi) lane = lane - lo < hi - lane ? lo : hi
      add(center - sign * rank.half, lane)
      add(center + sign * rank.half, lane)
    }
    add(dst[along] - sign * ranks.get(dst[along])!.half, end)
    add(dst[along] - (sign * dst[depth]) / 2, end)
    const coord = (p: number, q: number) => (vertical ? [q, p] : [p, q])
    // Match the tangents on both sides of every knot. Short straight exits
    // get a smaller handle so a curve never doubles back into its rank.
    const handles = points.map(
      ({ p }, i) =>
        sign *
        0.46 *
        Math.min(
          i ? Math.abs(p - points[i - 1]!.p) : Infinity,
          i + 1 < points.length ? Math.abs(points[i + 1]!.p - p) : Infinity,
        ),
    )
    const path = points
      .map(({ p, q }, i) => {
        const last = points[i - 1]
        if (!last) return 'M' + coord(p, q).join(' ')
        return (
          'C' +
          [...coord(last.p + handles[i - 1]!, last.q), ...coord(p - handles[i]!, q), ...coord(p, q)].join(' ')
        )
      })
      .join(' ')
    return { from: v, to: w, path }
  })
  return { width: g.graph().width as number, height: g.graph().height as number, positions, edges: paths }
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
export function memberGraph<T extends Work>(
  tasks: T[],
  expanded: ReadonlySet<string>,
  roster: readonly string[] = [],
) {
  const nodes = new Map<string, { id: string; sid: string; tasks: T[]; deps: string[]; height: number }>()
  for (const sid of roster) {
    if (!sid) continue
    const id = 'session:' + sid
    nodes.set(id, { id, sid, tasks: [], deps: [], height: card.height + (expanded.has(id) ? 64 : 0) })
  }
  const key = (t: T) => (t.sid ? 'session:' + t.sid : 'vacancy:' + t.id)
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const pairs = new Map<string, Map<string, { source: T; target: T }[]>>()
  for (const task of tasks) {
    const id = key(task)
    let group = nodes.get(id)
    if (!group) {
      group = { id, sid: task.sid, tasks: [], deps: [], height: card.height }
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

// Roster links are layout-only. Never turn the lead into a task prerequisite
// or use a membership line for a task/message preview.
export function memberTopology(
  nodes: Iterable<{ id: string; sid: string; deps: string[]; height: number }>,
  leader: string,
  members: readonly string[],
) {
  const rows = Array.from(nodes)
  const lead = rows.find((n) => n.sid && n.sid === leader)
  const roster = new Set(members)
  return rows.map(({ id, sid, deps, height }) => {
    const connect =
      lead && sid && sid !== leader && roster.has(sid) && !deps.includes(lead.id) && !lead.deps.includes(id)
    return { id, height, deps: connect ? [...deps, lead.id] : deps }
  })
}

// Disconnected sessions have no task ranks. Lay them out as a compact roster,
// keeping the first (lead) node in view without inventing dependency edges.
export function rosterLayout(
  nodes: { id: string; height: number }[],
  vertical: boolean,
): ReturnType<typeof dependencyLayout> {
  const gap = 18
  const n = nodes.length
  if (!n) return dependencyLayout([], vertical)
  const breadth = Math.min(n, Math.ceil(Math.sqrt(n * 1.5)))
  const columns = vertical ? Math.ceil(n / breadth) : breadth
  const rows = Math.ceil(n / columns)
  const positions = new Map<string, Point>()
  let y = gap
  for (let r = 0; r < rows; r++) {
    let height = 0
    for (let c = 0; c < columns; c++) {
      const item = nodes[vertical ? c * rows + r : r * columns + c]
      if (!item) continue
      positions.set(item.id, { x: gap + c * (card.width + gap), y })
      height = Math.max(height, item.height)
    }
    y += height + gap
  }
  return { width: gap + columns * (card.width + gap), height: y, positions, edges: [] }
}
