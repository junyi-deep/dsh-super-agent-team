import { engine, names, type Engine, type Member, type Row, type Team } from '../shared/schema.ts'

export type Formation = { only?: boolean; reuse?: boolean; fill?: boolean; history?: Engine }

export const defaultTeamFill = (team?: Pick<Team, 'mode'>) => (team?.mode ?? 'auto') === 'auto'

export function teamDraft(team?: string, options: Formation = {}, mission?: string) {
  const prefix = mission ? '编排' : options.only ? '只编队' : '编队并执行'
  const target = team ? '【' + team + '】' : ''
  const scope = options.history ? ' ' + names[options.history] + ' ' : ''
  // Omission preserves the mode's scoped default. Opting out must also be
  // visible in the editable native draft and override any requested seats.
  const fill = options.fill === undefined ? '' : options.fill ? '缺员自动补齐，' : '不新建会话，'
  const modifiers = mission
    ? '补充【' + mission.slice(0, 8) + '】：'
    : (options.reuse ? '复用历史' + scope + '会话，' : '') + fill
  return prefix + '：' + target + modifiers
}

// The workspace selector may list other teams. A solo conversation must
// never inherit an unrelated team's controls or leader just by opening it.
export function activeTeam(teams: Team[], sid: string, selection?: string) {
  const chosen = teams.find((t) => t.id === selection)
  if (chosen) return chosen
  const led = teams.filter((t) => t.leader === sid)
  if (!led.length && selection === '') return
  return (
    led.sort((a, b) => (b.chatAt ?? 0) - (a.chatAt ?? 0))[0] ??
    teams.find((t) => t.members.some((m) => m.sid === sid))
  )
}

export function directory(
  members: Member[],
  rows: Row[],
  wid: string,
  dir: (wid: string) => string,
  query: string,
) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (m?: Member, r?: Row) => {
    if (!words.length) return true
    const text = [
      m?.role,
      r?.title,
      r?.id,
      names[engine(r?.provider ?? m?.provider ?? '')],
      r?.model,
      dir(r?.wid ?? m?.wid ?? ''),
    ]
      .join(' ')
      .toLowerCase()
    return words.every((w) => text.includes(w))
  }
  const lookup = new Map(rows.map((r) => [r.id, r]))
  const joined = new Set(members.map((m) => m.sid))
  const local: Row[] = []
  const other: Row[] = []
  for (const r of rows) {
    if (r.archived || r.child || !r.wid || joined.has(r.id)) continue
    if (r.wid !== wid && !words.length) continue
    if (matches(undefined, r)) (r.wid === wid ? local : other).push(r)
  }
  return { members: members.filter((m) => matches(m, lookup.get(m.sid))), local, other }
}

// Manual selection is still available when same-name sessions were left out of auto matching.
export function sessionSuffixes(rows: Row[]) {
  const first = new Map<string, string>()
  const suffixes = new Map<string, string>()
  for (const r of rows) {
    if (r.archived || r.child || !r.wid) continue
    const key = JSON.stringify([r.wid, r.title])
    const prior = first.get(key)
    if (!prior) first.set(key, r.id)
    else {
      suffixes.set(prior, prior.slice(-8))
      suffixes.set(r.id, r.id.slice(-8))
    }
  }
  return suffixes
}
