import { botTitle, type Card, type Desk } from '../shared/desk.ts'
import type { Group } from '../shared/missions.ts'
import { filterOverview, type Overview } from '../shared/overview.ts'
import type { Command, Team } from '../shared/schema.ts'
import { participant } from './presentation.ts'

export type Scope = {
  tid: string
  project: string
  source: string
  query: string
  mode: 'all' | 'archive' | 'issues' | 'results'
}

export type ReadVersions = Map<string, number>

// An explicit session choice is never substituted if it vanishes on refresh.
export function firstTeam(board: Overview, sid: string, revision: number): Command | undefined {
  const row = board.sessions.find((s) => s.id === sid && !s.archived && !s.child && !s.unavailable)
  const space = row && board.workspaces.find((w) => w.id === row.wid)
  if (!row || !space || board.teams.length) return
  const team = !space.title || space.title === 'default-workspace' ? '我的团队' : space.title + '团队'
  const title = row.blank || !row.title.trim() ? team : row.title
  return {
    action: 'team',
    mode: 'plan',
    workspace: row.wid,
    sid: row.id,
    title: [...title].slice(0, 80).join(''),
    revision,
  }
}
export function resultKey(c: Pick<Card, 'tid' | 'mid'>) {
  return JSON.stringify([c.tid, c.mid])
}
export function elapsed(start: number, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const mins = Math.floor(seconds / 60)
  if (mins >= 60) return Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分'
  if (mins) return mins + ' 分 ' + (seconds % 60) + ' 秒'
  return seconds + ' 秒'
}
export function scopeDesk(board: Overview, desk: Desk, scope: Scope, read: ReadVersions = new Map()) {
  const { byId, teams: all, space } = filterOverview(board, '')
  // A team's goal can outlive a session rename. Read the live title on each
  // overview, including renames made from DSH or another connected client.
  const teams = all.map((t) => ({ ...t, teamName: t.name, name: botTitle(t, byId.get(t.leader)) }))
  const bots = new Map(desk.bots.map((bot) => [bot.tid, bot]))
  const needles = scope.query.trim().toLowerCase().split(/\s+/)
  const match = (...parts: string[]) => {
    const text = parts.join(' ').toLowerCase()
    return needles.every((term) => text.includes(term))
  }
  const index = new Map(
    teams.map((t) => {
      const bot = bots.get(t.id)
      const text = [
        t.name,
        t.teamName,
        space(t.wid),
        '@' + bot?.handle,
        bot?.bio,
        ...t.members.map((sid) => {
          const r = byId.get(sid)
          return r && [r.title, r.model, r.provider, space(r.wid)].join(' ')
        }),
      ].join(' ')
      return [t.id, text]
    }),
  )
  const matchedTeams = new Set(filterOverview(board, scope.query).teams.map((t) => t.id))
  const visibleTeam = (tid: string) => matchedTeams.has(tid) || match(index.get(tid) || '')
  const accepts = (tid: string) => !scope.tid || scope.tid === tid
  const cards = desk.cards
    .filter(
      (c) =>
        accepts(c.tid) &&
        (!scope.project || scope.project === c.project) &&
        (!scope.source || scope.source === c.source) &&
        (visibleTeam(c.tid) ||
          match(
            index.get(c.tid) || '',
            c.title,
            c.code,
            c.project,
            c.source,
            c.status,
            c.reason,
            c.activity,
          )),
    )
    .sort((a, b) => b.at - a.at)
  const isUnread = (c: Card) =>
    c.group !== 'archived' && (c.deliveryVersion ?? 0) > (read.get(resultKey(c)) ?? 0)
  const newResults = new Map<string, number>()
  for (const c of desk.cards) {
    if (isUnread(c)) newResults.set(c.tid, (newResults.get(c.tid) ?? 0) + 1)
  }
  const selected = new Set(cards.map(resultKey))
  const issues = desk.issues.filter((i) =>
    i.mid
      ? selected.has(resultKey(i))
      : !scope.project &&
        !scope.source &&
        accepts(i.tid) &&
        (visibleTeam(i.tid) || match(index.get(i.tid) || '', i.reason, byId.get(i.sid)?.title || '')),
  )
  const count = new Map<string, number>()
  for (const card of desk.cards) {
    if (card.group === 'done' || card.group === 'archived') continue
    count.set(card.tid, (count.get(card.tid) || 0) + 1)
  }
  return {
    byId,
    teams,
    bots,
    space,
    count,
    issues,
    isUnread,
    newResults,
    unread: cards.filter(isUnread).length,
    directory: teams.filter((t) => visibleTeam(t.id)),
    archived: cards.filter((c) => c.group === 'archived').length,
    cards: cards.filter((c) =>
      scope.mode === 'results'
        ? isUnread(c)
        : scope.mode === 'archive'
          ? c.group === 'archived'
          : c.group !== 'archived',
    ),
  }
}

export function age(at: number, now = Date.now()) {
  if (!at) return ''
  const mins = Math.max(0, Math.floor((now - at) / 60000))
  return !mins
    ? '刚刚'
    : mins < 60
      ? mins + ' 分钟前'
      : mins < 1440
        ? Math.floor(mins / 60) + ' 小时前'
        : Math.floor(mins / 1440) + ' 天前'
}

export const lanes: Record<Card['group'], string> = {
  attention: '等我处理',
  running: '进行中',
  todo: '待办',
  done: '已完成',
  archived: '已归档',
}

export function cardBadge(c: Card, board: boolean) {
  const status = c.reason || c.status
  const repeated = status === lanes[c.group] || (c.group === 'running' && status === '执行中')
  const progress = board && c.group === 'done' && c.total > 0 ? c.done + '/' + c.total : ''
  return [repeated ? '' : status, progress].filter(Boolean).join(' ')
}

export function timeline(
  t: Team,
  root: Group,
  lookup: Parameters<typeof participant>[2],
  space: Parameters<typeof participant>[3],
) {
  const label = (sid: string) => participant(sid, t.members, lookup, space)
  const ids = new Set(root.steps.map((task) => task.id))
  // Shared sessions can work on unrelated requests. Never infer association from participant alone.
  return [
    ...[...(root.events ?? [])].reverse(),
    ...t.messages
      .filter((m) => ids.has(m.task))
      .map((m) => ({
        at: m.at,
        kind: label(m.from) + (m.to ? ' → ' + label(m.to) : ''),
        text: m.text,
      })),
    ...root.steps.flatMap((step) => [
      ...(step.started
        ? [
            {
              at: step.started,
              kind: label(step.routed ?? step.sid),
              text: '开始执行 · ' + step.title,
            },
          ]
        : []),
      ...(step.history ?? [])
        .filter((run) => run.ended)
        .map((run) => ({
          at: run.ended,
          kind: label(run.sid),
          text: step.title + ' · ' + (run.note || '第 ' + run.number + ' 次执行结束'),
        })),
    ]),
  ].sort((a, b) => b.at - a.at)
}

type Member = Overview['teams'][number]
type Bot = Desk['bots'][number]

// A team may be working and waiting for a separate review at the same time.
// Keep the live activity visible and put the outstanding count in its own slot.
export function presence(t: Member, b: Bot | undefined, running = false, issue = '') {
  if (!b || !b.available || t.paused || !b.accepting)
    return {
      state: 'away',
      label: b?.reason || (t.paused ? '执行已暂停' : !b ? '主控不可用' : '已暂停接单'),
    }
  if (b.activity === '等待答复') return { state: 'waiting', label: b.activity }
  if (t.running || running || b.activity) return { state: 'busy', label: b.activity || '执行中' }
  if (issue || t.reason) return { state: 'waiting', label: issue || t.reason }
  return { state: 'ready', label: '可接单' }
}

export function botGroups(view: ReturnType<typeof scopeDesk>, query: string) {
  const groups = new Map<string, typeof view.teams>()
  const terms = query.toLowerCase().trim().split(/\s+/)
  for (const t of view.teams) {
    const bot = view.bots.get(t.id)
    const label = [t.name, t.teamName, '@' + bot?.handle, view.space(t.wid), bot?.bio].join(' ').toLowerCase()
    if (!terms.every((part) => label.includes(part))) continue
    const group = groups.get(t.wid) ?? []
    group.push(t)
    groups.set(t.wid, group)
  }
  return [...groups].map(([wid, teams]) => ({ wid, name: view.space(wid), teams }))
}
