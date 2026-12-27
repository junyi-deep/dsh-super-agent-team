// Historical one-shot format adapted from @zaimokuza/dsh-acp-adapter, see NOTICE.
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { AssistantStreamAccumulator, MessageId } from '@deepseek-ai/dsh-llm'
import {
  SESSION_FORMAT_VERSION,
  SessionId,
  SessionLogOffset,
  SessionSeq,
  type SessionEvent,
  type SessionHeader,
  type Session,
} from '@deepseek-ai/dsh-session'
import { SessionAlreadyExistsError, type SessionHandle } from '@deepseek-ai/dsh-session-persistence'
import { validateSessionLog } from '@deepseek-ai/dsh-session-store'
import { SUBAGENT_DESCRIPTOR_VERSION, foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import { cleanReport, collect, type Activity, type Delegation } from './delegations.ts'

type Journal = {
  recoverySnapshot: (sid: string) => Promise<{ dshSessionId: string; acpSessionId?: string; provider?: string }>
  activityPage: (
    sid: string,
    options: { limit: number; afterRevision: number; captureSnapshot?: true; snapshotHead?: number },
    signal: AbortSignal,
  ) => Promise<{ activities: Activity[]; head: number; hasMore: boolean; nextCursor: number | null }>
}
const supported = new Set(['acp-codex', 'acp-opencode'])
export function transcript(parent: SessionHeader, provider: string, child: Delegation) {
  const hash = createHash('sha256')
    .update(JSON.stringify([parent.id, provider, child.nativeId]))
    .digest('hex')
    .slice(0, 36)
  const id = SessionId('session-sat-' + hash)
  const { start, end } = child
  const label = cleanReport(child.label).replace(/\s+/g, ' ').slice(0, 100)
  const header: SessionHeader = {
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: start,
    isSeeded: false,
    cwd: parent.cwd,
    parentSession: parent.id,
    origin: 'subagent',
    delegationDepth: (parent.delegationDepth ?? 0) + 1,
  }
  const output = cleanReport(child.result).slice(0, 12000)
  const stream = new AssistantStreamAccumulator()
  stream.push({ time: end, chunk: { type: 'block-start', index: 0, blockType: 'text' } })
  stream.push({ time: end, chunk: { type: 'text-delta', index: 0, text: output } })
  stream.push({ time: end, chunk: { type: 'block-end', index: 0, block: { type: 'text', text: output } } })
  stream.push({ time: end, chunk: { type: 'finish', reason: { kind: 'stop' } } })
  const events: SessionEvent[] = [
    {
      type: 'subagent/descriptor',
      seq: SessionSeq(0),
      time: start,
      data: { version: SUBAGENT_DESCRIPTOR_VERSION, mode: 'one-shot', provider: 'dsh-super-agent-team', label },
    },
    { type: 'turn/start', seq: SessionSeq(1), time: start, data: { turn: 1 } },
    { type: 'step/start', seq: SessionSeq(2), time: start, data: { turn: 1, step: 1 } },
    {
      type: 'user/message',
      seq: SessionSeq(3),
      time: start,
      data: {
        id: MessageId(id + '-task'),
        role: 'user',
        content: [{ type: 'text', text: cleanReport(child.task).slice(0, 12000) }],
        source: { kind: 'user' },
      },
      surfaceOp: 'append',
    },
    {
      type: 'assistant/message',
      seq: SessionSeq(4),
      time: end,
      data: {
        turn: 1,
        step: 1,
        message: {
          id: MessageId(id + '-result'),
          role: 'assistant',
          content: [{ type: 'text', text: output }],
          source: { kind: 'model', provider, model: 'external-subagent' },
        },
        stream: [...stream.snapshot()],
      },
      surfaceOp: 'append',
    },
    { type: 'step/end', seq: SessionSeq(5), time: end, data: { turn: 1, step: 1 } },
    { type: 'turn/end', seq: SessionSeq(6), time: end, data: { turn: 1, reason: { kind: 'completed' } } },
  ]
  validateSessionLog(header, events, SessionLogOffset(0))
  if (foldSubagentDescriptor(events)?.mode !== 'one-shot') throw Error('Invalid projected transcript')
  return { header, events, label }
}

async function commit(ctx: Context, session: Session, entry: ReturnType<typeof transcript>, signal: AbortSignal) {
  const { header, events, label } = entry
  const visible = () =>
    ctx.sessionProjections
      .snapshot(session, ['subagentCatalog'])
      .values.subagentCatalog?.some((row) => row.id === header.id)
  if (visible() !== false) return
  if (!(await ctx.sessions.flush(session))) return
  signal.throwIfAborted()
  let handle: SessionHandle
  try {
    handle = await ctx.sessionPersistence.create(header)
  } catch (error) {
    if (!(error instanceof SessionAlreadyExistsError)) throw error
    handle = await ctx.sessionPersistence.open(header.id, 'write')
  }
  {
    await using writer = handle
    const prior = (await writer.read()).events
    // Only finish a matching interrupted append. Never overwrite another history.
    if (
      writer.header.parentSession !== session.id ||
      writer.header.createdAt !== header.createdAt ||
      writer.header.origin !== 'subagent' ||
      writer.header.cwd !== header.cwd ||
      JSON.stringify(prior) !== JSON.stringify(events.slice(0, prior.length))
    )
      return
    if (prior.length < events.length) await writer.append(events.slice(prior.length))
    await writer.flush()
  }
  signal.throwIfAborted()
  if (ctx.sessions.get(session.id) !== session || visible() !== false) return
  session.append('subagent/catalog', {
    version: 0,
    childId: header.id,
    childCreatedAt: header.createdAt,
    mode: 'one-shot',
    label,
  })
  await ctx.sessions.flush(session)
}

export class NativeChildren {
  private active = new Map<string, Promise<void>>()
  constructor(
    private ctx: Context,
    private signal: AbortSignal,
  ) {}
  sync(sid: SessionId) {
    const current = this.active.get(sid)
    if (current) return current
    const job = this.read(sid)
      .catch(() => {
        if (!this.signal.aborted)
          this.ctx.logger.warn('Could not project ACP delegation. Original activity remains in ACP diagnostics.')
      })
      .finally(() => this.active.delete(sid))
    this.active.set(sid, job)
    return job
  }
  private async read(sid: SessionId) {
    const { ctx, signal } = this
    const session = ctx.sessions.get(sid)
    const provider = session?.requestHeader()?.config.provider
    if (!session || !provider || !supported.has(provider) || session.header.origin === 'subagent') return
    // Standard ACP owns Codex children, including reused and nested sessions.
    if (provider === 'acp-codex' && ctx.get('agentBridgeChildren', false)) return
    const journal = ctx.get('dshAcp' as never, false) as Journal | undefined
    if (!journal?.activityPage || !journal.recoverySnapshot) return
    const binding = await journal.recoverySnapshot(sid)
    if (binding.dshSessionId !== sid || binding.provider !== provider || !binding.acpSessionId) return
    const rows: Activity[] = []
    let cursor = 0,
      head: number | undefined
    // Bound work on very long sessions. Do not publish a partial snapshot.
    for (let n = 0; n < 64; n++) {
      const page = await journal.activityPage(
        sid,
        {
          limit: 100,
          afterRevision: cursor,
          ...(head === undefined ? { captureSnapshot: true } : { snapshotHead: head }),
        },
        signal,
      )
      head ??= page.head
      rows.push(...page.activities)
      if (!page.hasMore) {
        for (const child of collect(provider, sid, binding.acpSessionId, rows)) {
          signal.throwIfAborted()
          await commit(ctx, session, transcript(session.header, provider, child), signal)
        }
        return
      }
      if (page.nextCursor === null || page.nextCursor <= cursor) return
      cursor = page.nextCursor
    }
  }
}
