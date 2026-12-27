import { createHash } from 'node:crypto'
import type { BotInbox } from '../shared/intake.ts'
import type { Catalog, State, Team } from '../shared/schema.ts'
import type { Mission } from '../shared/missions.ts'

// Compatibility only. Older Cordis plugins can finish loading without gaining
// access to the internal message path or draining previously queued receipts.
async function retired(): Promise<never> {
  throw Error('外部接入已停用。请在 DSH 会话输入框中按 @ 选择主控并发送消息。')
}
export const retiredInbox = Object.freeze<BotInbox>({
  version: 1,
  listBots: async () => [],
  poll: async () => null,
  accept: retired,
  append: retired,
  requestCancel: retired,
  getStatus: retired,
  ack: retired,
})

export function targetIdentity(team:Team, leader:{provider:string;model:string}) {
  return createHash('sha256').update(JSON.stringify([team.id, team.wid, team.leader, leader.provider, leader.model])).digest('hex')
}

// Previously accepted external drafts still require explicit review and an
// unchanged destination. Never migrate their content into a private session.
export function assertExternal(s: State, c: Catalog, team: Team, m: Mission) {
  if (!m.external) return
  const ticket = s.intake?.tickets.find(
    (t) => t.id === m.external && t.mission === m.id && t.botId === team.id,
  )
  const route = s.intake?.routes.find((r) => r.id === ticket?.routeId && r.botId === team.id && !r.revoked)
  const leader = c.sessions.find((x) => x.id === team.leader && x.wid === team.wid && !x.archived && !x.child)
  if (
    !route ||
    !leader ||
    route.target !== targetIdentity(team,leader)
  )
    throw Error('历史工单来源或目标不可用，请核对原会话')
}

// Keep transport history on disk, outside the UI and host integration APIs.
export function publicState(s: State): State {
  const { intake: _, ...view } = s
  return view
}
