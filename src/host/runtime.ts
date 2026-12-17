import type {} from '@deepseek-ai/dsh-user-approval/types'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-subagent'
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { randomUUID } from 'node:crypto'
import type { Catalog, Command, Child } from '../shared/schema.ts'
import { cleanReport } from './delegations.ts'
import { need } from './board.ts'
import { quotaUntil } from './workflow.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'super-agent-team': {
      kind: 'super-agent-team'
      run: string
      sender: string
      form?: 'relay'
      senderSessionId?: string
      botHandle?: string
    }
  }
}
export interface Output {
  quotaUntil?: number
  failureHint?: string
  status: 'completed' | 'failed' | 'unknown' | 'cancelled'
  text: string
  tokens: number
  proof: string
}
export interface Handle {
  stop: () => boolean
  finished: Promise<Output>
}
export interface Host {
  catalog(): Promise<Catalog>
  defaultModel?(): { provider: string; model: string }
  models(provider: string): Promise<string[]>
  create(q: Command): Promise<string>
  history(id: string): Promise<string>
  rename?(id: string, title: string): Promise<void>
  children(id: string): Promise<Child[]>
  send(
    id: string,
    body: string,
    from: string,
    provider: string,
    valid: () => boolean,
    run?: string,
    direct?: { handle: string },
  ): Promise<Handle | undefined>
  receipt?(id: string, run: string): Promise<Output | undefined>
}
export function excerpt(entries: { role: string; text: string }[], budget = 5500) {
  const eligible = entries.filter((x) => x.text.trim())
  const first = eligible.find((x) => x.role === 'user')
  const recent = eligible
    .slice(-8)
    .filter((x) => x !== first)
    .map((x) => x.role + ' · ' + x.text.slice(0, 1400))
    .join('\n')
  return [first ? 'user · ' + first.text.slice(0, 1400) : '', recent.slice(-budget)]
    .filter(Boolean)
    .join('\n')
}
function textParts(content: readonly { type: string; text?: string }[]) {
  return content
    .filter((p) => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
}
// pi-acp may concatenate buildStartupInfo() and the answer in a single block.
// Strip its generated sections, not the entire block or an ordinary list answer.
function withoutPiStartup(value: string) {
  const header = /^pi v\d+\.\d+\.\d+[^\n]*\r?\n---(?:\r?\n|$)/i.exec(value)
  if (!header) return value
  const lines = value.slice(header[0].length).split(/\r?\n/)
  let i = 0
  while (i < lines.length) {
    if (!lines[i]?.trim()) {
      i++
      continue
    }
    if (lines[i] === '---' && lines[i + 1]?.startsWith('New version available: v')) {
      i += 2
      continue
    }
    if (!/^## (Context|Skills|Extensions|Prompts|Prompt templates)$/.test(lines[i]!)) break
    i++
    while (/^\s*- /.test(lines[i] ?? '')) i++
  }
  return lines.slice(i).join('\n')
}
export function deliveryText(content: readonly { type: string; text?: string }[]) {
  const clean = content
    .filter(
      (p) =>
        p.type === 'text' &&
        !/^> \*\*Warning:\*\* Auto mode's built-in safety check/.test(p.text?.trim() ?? ''),
    )
    .map((p) => withoutPiStartup(p.text || ''))
    .filter(Boolean)
  return cleanReport(clean.join('\n').trim())
}
export function route(s: string) {
  return s.startsWith('acp-') ? s : 'dsh'
}
export function readTurn(events: readonly SessionEvent[], messageId: string): Output {
  const index = events.findIndex((e) => e.type === 'user/message' && e.data.id === messageId)
  const checks = new Set<string>()
  const out: Output = { status: 'unknown', text: '', tokens: 0, proof: '' }
  if (index < 0) return out
  let denied: 'failed' | 'cancelled' | undefined
  for (const e of events.slice(index + 1)) {
    if (e.type === 'user/message' && ['user', 'super-agent-team'].includes(e.data.source.kind))
      return { ...out, status: 'unknown', text: '本轮还有其他人工输入，需核对结果' }
    if (e.type === 'approval/decided' && e.data.outcome !== 'allowed-once') {
      denied = e.data.outcome === 'cancelled' ? 'cancelled' : 'failed'
    }
    if (e.type === 'assistant/message') {
      const usage = e.data.usage
      if (usage) out.tokens += (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0)
      out.text = deliveryText(e.data.message.content).trim().slice(-12000) || out.text
    }
    if (e.type === 'tool/call' && ['bash', 'pwsh', 'run_code'].includes(e.data.name))
      checks.add(e.data.callId)
    if (e.type === 'tool/result') {
      const v = e.data.message
      if (!v.isError && checks.has(v.toolCallId)) out.proof = textParts(v.content).slice(-4000)
    }
    if (e.type === 'turn/end') {
      if (denied) return withheld(out, denied)
      if (e.data.reason.kind === 'error') {
        const until = quotaUntil(e.data.reason.error, e.time)
        if (until !== undefined) out.quotaUntil = until
        // Only structured errors may describe dispatch. Never echo agent output
        // or infer that an in-flight prompt is safe to repeat.
        switch (e.data.reason.error.code) {
          case 'ACP_CLAUDE_SIGN_IN_REQUIRED':
            out.failureHint = 'Claude Code 未登录，消息未发送。请登录或配置 API 后重发。'
            break
          case 'ACP_AUTH_REQUIRED':
            out.failureHint = '请先完成登录。如有「恢复选项」，请重新连接原会话并核对上次结果。'
            break
          case 'ACP_RECOVERY_REQUIRED':
            out.failureHint = '请打开「恢复选项」，重新连接原会话并核对上次结果。'
            break
        }
      }
      out.status =
        e.data.reason.kind === 'completed'
          ? 'completed'
          : e.data.reason.kind === 'aborted'
            ? 'cancelled'
            : 'failed'
      if (out.status !== 'completed') {
        out.proof = ''
        out.text =
          out.failureHint ??
          (out.status === 'cancelled' ? '原生会话已中止本轮操作。' : '原生回合执行失败，请查看原生对话。')
      }
      break
    }
  }
  return out
}

function withheld(out: Output, status: 'failed' | 'cancelled' | 'unknown'): Output {
  return {
    status,
    tokens: out.tokens,
    proof: '',
    text:
      status === 'unknown'
        ? '无法核对本轮工具授权，请查看原生对话。'
        : '本轮有操作未获批准，请核对原生对话。',
  }
}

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
export async function verifyPermissions(
  journal: PermissionJournal | undefined,
  sid: string,
  events: readonly SessionEvent[],
  messageId: string,
  out: Output,
): Promise<Output> {
  if (out.status === 'unknown' || out.status === 'cancelled') return out
  const unverified = () => (out.status === 'failed' ? out : withheld(out, 'unknown'))
  const start = events.findIndex((e) => e.type === 'user/message' && e.data.id === messageId)
  const from = events[start]?.time
  const to = events.find((e, i) => i > start && e.type === 'turn/end')?.time
  if (!journal?.auditTimeline || from === undefined || to === undefined || from > to) return unverified()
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
      return unverified()
    for (const e of page.entries) {
      if (e.kind !== 'permission' || e.time < from || e.time > to) continue
      if (
        e.status === 'reject_once' ||
        e.status === 'reject_always' ||
        e.status === 'deny' ||
        e.summaryCode === 'permission.pre-tool-denied'
      )
        return withheld(out, 'failed')
      if (e.status === 'cancelled' || e.summaryCode === 'permission.decision-withdrawn')
        return withheld(out, 'cancelled')
    }
    if (!page.hasMore || page.entries.some((e) => e.time < from)) return out
    if (page.nextCursor === null || page.nextCursor >= (beforeSeq ?? Infinity)) break
    snapshotHead = page.snapshotHead
    beforeSeq = page.nextCursor
  }
  return unverified()
}

export class NativeHost implements Host {
  constructor(
    private ctx: Context,
    private signal: AbortSignal,
    private projections?: import('./projection.ts').NativeChildren,
  ) {}
  defaultModel() {
    return this.ctx.agentDefaultModel.currentSelection()
  }
  async catalog(includePending = true): Promise<Catalog> {
    const { workspaceRegistry: ws, sessionController: ctrl } = this.ctx
    const { items } = await ctrl.list({}, this.signal)
    const dirs = ws.list()
    const owner = new Map(dirs.flatMap((w) => w.sessionIds.map((id) => [id, w.id] as const)))
    const sessions = items.map((r) => {
      const proj = r.projections?.values as
        | {
            title?: { title?: string } | string
            modelSelection?: { next?: { provider: string; model: string } }
          }
        | undefined
      const selection = proj?.modelSelection?.next ?? this.ctx.agents.get(r.sessionId)?.model.current()
      const title = typeof proj?.title === 'string' ? proj.title : proj?.title?.title
      return {
        id: r.sessionId,
        wid: owner.get(r.sessionId) ?? dirs.find((d) => d.path === r.cwd)?.id ?? '',
        title: title || '会话 ' + r.sessionId.slice(-8),
        provider: selection?.provider ?? '',
        model: selection?.model ?? '',
        running: r.running,
        blank: r.blank,
        archived: ws.archivedSessionIds.includes(r.sessionId),
        pending: 0,
        child: r.origin === 'subagent',
      }
    })
    if (includePending)
      await Promise.all(
        sessions
          .filter((r) => r.running)
          .map(async (r) => {
            const st = await ctrl.state({ sessionId: r.id }, this.signal).catch(() => null)
            r.pending = st?.pendingInput.length ?? 0
          }),
      )
    return {
      sessions,
      workspaces: dirs.map((w) => ({ id: w.id, path: w.path, title: w.title || w.path })),
      providers: this.ctx.llm.listProviders().map((p) => ({ id: p.id, name: p.name || p.id })),
    }
  }
  async models(provider: string) {
    return (await this.ctx.llm.listModels(provider)).map((m) => m.id)
  }
  async create(q: Command) {
    const ctrl = this.ctx.sessionController
    const workspaceId = need(
      this.ctx.workspaceRegistry.list().find((w) => w.id === q.workspace),
      '工作区不存在',
    ).id
    const provider = q.provider
    const model = provider ? q.model || (await this.models(provider))[0] : undefined
    if (provider) {
      need(model, '此内核没有可用模型，请检查 ACP 连接和登录状态')
      await this.ctx.llm.resolveCallConfig({ provider, model: need(model) })
    }
    const { sessionId } = await ctrl.create({
      workspaceId,
      sessionId: ('session-' + randomUUID()) as SessionId,
    })
    const found = await ctrl.resolveAgent(sessionId)
    if ('error' in found) throw found.error
    if (provider && model) found.agent.model.select({ provider, model })
    if (q.title) await ctrl.rename({ sessionId, title: q.title })
    return sessionId
  }
  async agent(id: string) {
    const sid = id as SessionId
    need(!this.ctx.workspaceRegistry.archivedSessionIds.includes(sid), '会话已归档')
    const found = await this.ctx.sessionController.resolveAgent(sid)
    if ('error' in found) throw found.error
    return found.agent
  }
  async rename(id: string, title: string) {
    const result = await this.ctx.sessionController.rename({ sessionId: id as SessionId, title })
    if (result && typeof result === 'object' && 'error' in result) throw result.error
  }
  async children(id: string) {
    await this.projections?.sync(id as SessionId)
    const rows = await this.ctx.subagents.listDescendants(id as SessionId, this.signal)
    return rows.map((r) => ({
      id: r.id,
      parent: r.parentId,
      depth: r.depth,
      mode: r.kind === 'child' ? r.mode : 'diagnostic',
      label: r.kind === 'child' ? r.label || r.path || r.id : r.id,
      activity: r.kind === 'child' ? r.activity : r.reason,
    }))
  }
  async history(id: string) {
    const a = await this.agent(id)
    return excerpt(
      a.session
        .snapshotEvents()
        .flatMap((e) =>
          e.type === 'user/message' && e.data.source.kind === 'user'
            ? [{ role: 'user', text: textParts(e.data.content) }]
            : e.type === 'assistant/message'
              ? [{ role: 'assistant', text: deliveryText(e.data.message.content) }]
              : [],
        ),
    )
  }
  async result(id: string, events: readonly SessionEvent[], messageId: string, provider?: string) {
    const out = readTurn(events, messageId)
    if (!provider?.startsWith('acp-')) return out
    const journal = this.ctx.get('dshAcp' as never, false) as PermissionJournal | undefined
    return verifyPermissions(journal, id, events, messageId, out)
  }
  async receipt(id: string, run: string) {
    const agent = await this.agent(id)
    const events = agent.session.snapshotEvents()
    for (const e of events)
      if (
        e.type === 'user/message' &&
        e.data.source.kind === 'super-agent-team' &&
        e.data.source.run === run
      )
        return this.result(
          id,
          events,
          e.data.id,
          agent.session.requestHeader()?.config.provider ?? agent.model.current()?.provider,
        )
  }
  async send(
    id: string,
    body: string,
    from: string,
    provider: string,
    valid: () => boolean,
    run: string = randomUUID(),
    direct?: { handle: string },
  ): Promise<Handle | undefined> {
    const agent = await this.agent(id)
    this.signal.throwIfAborted()
    const selected = agent.model.current()?.provider
    need(!provider || route(selected ?? '') === route(provider), '会话已切换内核，需重新确认')
    if (!valid() || agent.status !== 'idle' || agent.inbox.nextTurn.length || agent.inbox.nextStep.length)
      return
    // A waking DSH turn renders only its model-facing content on expansion.
    // Attribute direct messages there too, never interpolating editable titles.
    const sender = /^[a-z0-9_.:-]{1,128}$/i.test(from) ? '来自 DSH 会话 ' + from : '来自其他 DSH 会话'
    const message = createUserMessage({
      content: [{ type: 'text', text: direct ? '【' + sender + '】\n' + body : body }],
      source: {
        kind: 'super-agent-team',
        run,
        sender: from,
        ...(direct && { form: 'relay' as const, senderSessionId: from, botHandle: direct.handle }),
      },
    })
    const before = agent.session.snapshotEvents().length
    agent.followup(message)
    const tail = () => agent.session.snapshotEvents().slice(before)
    return {
      stop: () => {
        const log = tail()
        if (
          agent.status !== 'running' ||
          log.some((e) => e.type === 'turn/end') ||
          !log.some((e) => e.type === 'user/message' && e.data.id === message.id) ||
          log.some((e) => e.type === 'user/message' && e.data.id !== message.id)
        )
          return false
        agent.cancel({ kind: 'parent' }, { keepInbox: true })
        return true
      },
      finished: agent.whenIdle().then(() => this.result(id, tail(), message.id, selected ?? provider)),
    }
  }
}
