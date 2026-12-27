import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { AgentBridgeV1, TurnVerdict } from '../shared/bridge.ts'
import type { NativeChildren } from './projection.ts'
import { engine } from '../shared/schema.ts'

type PermissionJournal = {
  auditTimeline(
    sid: string,
    request: {
      view: 'operations'
      newestFirst: true
      limit: number
      beforeSeq?: number
      snapshotHead?: number
    },
  ): Promise<{
    sessionId: string
    entries: readonly { kind: string; summaryCode: string; status: string | null; time: number }[]
    snapshotHead: number | null
    nextCursor: number | null
    unreadableRecords: number
    hasMore: boolean
  }>
}

// ACP may use a native question card instead of DSH approval/decided. A normal
// turn/end then only confirms that the model stopped. Check this exact session
// and turn before forwarding any output, including during restart recovery.
export async function auditTurn(
  journal: PermissionJournal | undefined,
  sid: string,
  events: readonly SessionEvent[],
  messageId: string,
): Promise<TurnVerdict> {
  const start = events.findIndex((e) => e.type === 'user/message' && e.data.id === messageId)
  const from = events[start]?.time
  const to = events.find((e, i) => i > start && e.type === 'turn/end')?.time
  if (!journal?.auditTimeline || from === undefined || to === undefined || from > to) return 'unknown'
  let beforeSeq: number | undefined, snapshotHead: number | undefined
  for (let n = 0; n < 32; n++) {
    const page = await journal
      .auditTimeline(sid, {
        view: 'operations',
        newestFirst: true,
        limit: 100,
        beforeSeq,
        snapshotHead,
      })
      .catch(() => undefined)
    if (
      !page ||
      page.sessionId !== sid ||
      page.unreadableRecords ||
      page.snapshotHead === null ||
      (snapshotHead !== undefined && snapshotHead !== page.snapshotHead)
    )
      return 'unknown'
    for (const e of page.entries) {
      if (e.kind !== 'permission' || e.time < from || e.time > to) continue
      if (
        e.status === 'reject_once' ||
        e.status === 'reject_always' ||
        e.status === 'deny' ||
        e.summaryCode === 'permission.pre-tool-denied'
      )
        return 'failed'
      if (e.status === 'cancelled' || e.summaryCode === 'permission.decision-withdrawn') return 'cancelled'
    }
    if (!page.hasMore || page.entries.some((e) => e.time < from)) return 'verified'
    if (page.nextCursor === null || page.nextCursor >= (beforeSeq ?? Infinity)) break
    snapshotHead = page.snapshotHead
    beforeSeq = page.nextCursor
  }
  return 'unknown'
}

type Adapter = PermissionJournal & {
  backendOf(
    sid: string,
  ): Promise<{ state: 'blank' } | { state: 'established'; provider: string; acpBinding?: boolean }>
  recoverySnapshot(sid: string): Promise<{ dshSessionId: string; kind: string; provider?: string | null }>
}

export function managedSelection(models: readonly string[], preference?: string) {
  if (!models.length) return
  if (preference)
    return models.includes(preference) ||
      preference === 'dsh-acp:current-config' ||
      preference === 'dsh-acp:agent-managed'
      ? preference
      : undefined
  return models.length === 1 ? models[0] : 'dsh-acp:current-config'
}

// The V1 service exists only as long as both the Bridge and the adapter do.
// The same contract covers the separately installed upstream adapter.
export function registerBridgeCapabilities(ctx: Context, children: Pick<NativeChildren, 'sync'>) {
  ctx.inject(['dshAcp' as never], (scope) => {
    const journal = scope.get('dshAcp' as never, false) as Adapter | undefined
    if (!journal) return
    let active = true
    scope.effect(() => () => {
      active = false
    })
    const describe: AgentBridgeV1['describe'] = (provider) => {
      if (
        !active ||
        !provider.startsWith('acp-') ||
        !scope.llm.listProviders().some((p) => p.id === provider)
      )
        return
      const local = scope.get('satLocalAgents', false)
      const kind = local ? local.kind(provider.slice(4)) : engine(provider)
      if (!kind || kind === 'dsh') return
      return { engine: kind }
    }
    const check = async (provider: string, sid: string, verified: boolean) => {
      if (!describe(provider) || !journal.backendOf || !journal.recoverySnapshot) return false
      const backend = await journal.backendOf(sid)
      if (backend.state === 'blank') return !verified && active
      if (backend.provider !== provider || (verified && !backend.acpBinding)) return false
      const recovery = await journal.recoverySnapshot(sid)
      return (
        active &&
        recovery.dshSessionId === sid &&
        recovery.kind === 'healthy' &&
        (!recovery.provider || recovery.provider === provider)
      )
    }
    scope.provide('agentBridgeV1', {
      version: 1,
      describe,
      resolveSelection: (provider, models, preference) =>
        describe(provider) ? managedSelection(models, preference) : undefined,
      async canDispatch(provider, sid) {
        try {
          return await check(provider, sid, false)
        } catch {
          return false
        }
      },
      async verifyTurn(sid, messageId, provider) {
        try {
          const session = scope.sessions.get(sid as SessionId)
          if (
            !session ||
            session.requestHeader()?.config.provider !== provider ||
            !(await check(provider, sid, true))
          )
            return 'unknown'
          const verdict = await auditTurn(journal, sid, session.snapshotEvents(), messageId)
          return active ? verdict : 'unknown'
        } catch {
          return 'unknown'
        }
      },
      syncChildren: (sid) => children.sync(sid as SessionId),
    })
  })
}
