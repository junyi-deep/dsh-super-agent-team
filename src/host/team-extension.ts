import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type {
  TeamExtensionV1,
  TeamChange,
  TeamOrigin,
  TeamTicket,
  TeamStatus,
} from '../shared/team-extension.ts'
import type { Catalog, State, Team } from '../shared/schema.ts'
import type { Engine } from './engine.ts'
import { directory, logEvent, runDesk } from './desk.ts'
import { need } from './board.ts'
import { assertExternal, targetIdentity } from './intake.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    superAgentTeamTasksV1: TeamExtensionV1
  }
}

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((v) => v.trim() === v)
const source = z.strictObject({
  connector: id,
  tenant: id,
  account: id,
  kind: z.enum(['dm', 'group']),
  conversation: id,
  thread: id.optional(),
  sender: id,
})
const binding = z.strictObject({ botId: id, target: id })
const ticket = z.strictObject({ source, binding, ticket: id })
const text = z.string().trim().min(1).max(5000)
const request = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('submit'), source, binding, text, messageId: id }),
  ticket.extend({ kind: z.literal('append'), text, messageId: id }),
  ticket.extend({ kind: z.literal('requestCancel'), messageId: id }),
])
const digest = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const origin = (v: TeamOrigin) =>
  digest('local:1', v.connector, v.tenant, v.account, v.kind, v.conversation, v.thread ?? null, v.sender)
const unavailable = '来源或目标已变化，请重新核对'
function target(s: State, c: Catalog, q: TeamChange | TeamTicket) {
  const team = need(
    s.teams.find((t) => t.id === q.binding.botId),
    unavailable,
  )
  const row = need(
    c.sessions.find((r) => r.id === team.leader && r.wid === team.wid && !r.child && !r.archived),
    unavailable,
  )
  need(row.provider && row.model && targetIdentity(team, row) === q.binding.target, unavailable)
  return team
}

function lookup(s: State, c: Catalog, t: Team, q: TeamTicket) {
  const record = need(
    s.intake?.tickets.find((x) => x.id === q.ticket && x.botId === t.id),
    unavailable,
  )
  const route = need(
    s.intake?.routes.find(
      (x) =>
        x.id === record.routeId && x.botId === t.id && x.id.startsWith('local:') && !x.revoked && !x.paused,
    ),
    unavailable,
  )
  need(route.digest === origin(q.source) && route.target === q.binding.target, unavailable)
  const m = need(
    t.missions?.find((x) => x.id === record.mission && x.external === q.ticket),
    unavailable,
  )
  assertExternal(s, c, t, m)
  return m
}
function read(s: State, c: Catalog, t: Team, q: TeamTicket): TeamStatus {
  const m = lookup(s, c, t, q)
  const tasks = t.tasks.filter((a) => a.mission === m.id)
  const done = tasks.filter((a) => a.phase === 'done').length
  const status = m.dismissed
    ? 'cancelled'
    : m.accepted
      ? 'accepted'
      : m.cancelRequested || m.hold
        ? 'attention'
        : m.pending && !m.planning
          ? 'pending'
          : (tasks.length && done === tasks.length) ||
              tasks.some((a) => ['waiting', 'failed', 'unknown', 'review'].includes(a.phase) || !a.approved)
            ? 'attention'
            : 'active'
  return { ticket: q.ticket, code: need(m.code), status, done, total: tasks.length }
}

// External work is always a reviewed draft. Only a local owner may initiate
// execution. Keep the old Inbox disabled, including its stored outbound queue.
export function receive(s: State, c: Catalog, input: TeamChange) {
  const q = request.parse(input)
  const t = target(s, c, q),
    fingerprint = digest(q)
  const scope = origin(q.source),
    key = digest(scope, q.messageId)
  const db = (s.intake ??= { routes: [], tickets: [], receipts: [], outbox: [] })
  const prior = db.receipts.find((r) => r.key === key)
  if (prior) {
    need(prior.fingerprint === fingerprint, '同一条消息不能更换目标或内容')
    return { ...read(s, c, t, { ...q, ticket: prior.ticketId }), duplicate: true }
  }
  need(db.receipts.length < 50000, '外部请求存储已满')
  let ref: string
  if (q.kind === 'submit') {
    need(t.bot?.accepting && !t.paused, '主控暂停接单')
    const result = runDesk(s, c, {
      action: 'create',
      tid: t.id,
      revision: s.revision,
      text: q.text,
      draft: true,
    })
    const m = need(t.missions?.find((x) => x.id === result.id))
    // Only the connector stores real platform IDs and the reply address.
    ref = 'local:' + randomUUID()
    const routeId = 'local:' + digest(scope, t.id, q.binding.target)
    const route = db.routes.find((r) => r.id === routeId)
    if (route) need(!route.paused && !route.revoked, unavailable)
    else
      db.routes.push({
        id: routeId,
        channel: 'IM',
        tenant: scope,
        account: scope,
        conversation: scope,
        sender: scope,
        kind: q.source.kind,
        botId: t.id,
        target: q.binding.target,
        digest: scope,
        paused: false,
        revoked: false,
      })
    m.external = ref
    db.tickets.push({
      id: ref,
      botId: t.id,
      routeId,
      mission: m.id,
      code: need(m.code),
      replyRef: ref,
      status: 'pending',
      at: Date.now(),
    })
  } else {
    ref = q.ticket
    const m = lookup(s, c, t, q)
    need(!m.accepted && !m.dismissed && !m.archived && !m.cancelRequested, '需求已关闭或正在请求取消')
    if (q.kind === 'requestCancel') {
      m.cancelRequested = true
      logEvent(m, 'cancel', '来源请求取消，请核对正在执行的步骤')
    } else {
      need([m.pending, m.followup?.text, q.text].filter(Boolean).join('\n').length <= 12000, '补充内容过长')
      if (m.planning) {
        need(!m.followup || m.followup.leader === t.leader, unavailable)
        m.followup = { leader: t.leader, text: [m.followup?.text, q.text].filter(Boolean).join('\n') }
      } else m.pending = [m.pending, q.text].filter(Boolean).join('\n')
      logEvent(m, 'append', q.text)
    }
  }
  db.receipts.push({ key, ticketId: ref, fingerprint })
  return { ...read(s, c, t, { ...q, ticket: ref }), duplicate: false }
}

export function teamExtension(engine: Engine, signal: AbortSignal) {
  const listeners = new Set<() => void>()
  signal.addEventListener('abort', () => listeners.clear(), { once: true })
  const service: TeamExtensionV1 = {
    version: 1,
    async listBots() {
      signal.throwIfAborted()
      const snapshot = await engine.snapshot()
      return directory(snapshot).flatMap((b) => {
        const t = snapshot.data.teams.find((x) => x.id === b.id)
        const row = snapshot.sessions.find((r) => r.id === b.leader)
        return t && row?.provider && row.model
          ? [{ botId: b.id, target: targetIdentity(t, row), handle: b.handle, accepting: !b.reason }]
          : []
      })
    },
    async getStatus(input) {
      signal.throwIfAborted()
      const q = ticket.parse(input)
      const view = await engine.snapshot()
      return read(view.data, view, target(view.data, view, q), q)
    },
    change(input) {
      signal.throwIfAborted()
      const q = request.parse(input)
      return engine.workflowWrite((s, c) => receive(s, c, q))
    },
    onChanged(cb) {
      signal.throwIfAborted()
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
  }
  return {
    service: Object.freeze(service),
    notify() {
      if (!listeners.size) return
      setImmediate(() => {
        for (const cb of listeners)
          void Promise.resolve()
            .then(cb)
            .catch(() => {})
      })
    },
  }
}
