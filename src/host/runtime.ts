import { workspaceDirectories } from './workspace-directories.ts'
import type {} from '@deepseek-ai/dsh-user-approval/types'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-subagent'
import type { SessionId, SessionEvent, SessionStore } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { randomUUID } from 'node:crypto'
import type { Catalog, Command, Child } from '../shared/schema.ts'
import { cleanReport, need, quotaUntil } from './session-utils.ts'
import type { AgentBridgeV1, TurnVerdict } from '../shared/bridge.ts'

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
  resolveSelection?(provider: string, models: readonly string[], preference?: string): string | undefined
  canDispatch?(provider: string, sid: string): Promise<boolean>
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
          case 'ACP_CODEX_SESSION_IN_USE':
            out.failureHint = '原会话被其他 Codex 客户端占用，消息未发送。请在那边关闭这条会话后重试。'
            break
          case 'ACP_CODEX_PROVIDER_CHANGED':
            out.failureHint = '无法使用原 Codex 服务商，消息未发送。请核对原会话的服务商配置及策略。'
            break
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

export function checkedOutput(out: Output, verdict: TurnVerdict) {
  if (out.status === 'unknown' || out.status === 'cancelled' || verdict === 'verified') return out
  if (verdict === 'unknown' && out.status === 'failed') return out
  return withheld(out, verdict)
}

export class NativeHost implements Host {
  constructor(
    private ctx: Context,
    private signal: AbortSignal,
  ) {}
  private bridge(provider?: string): AgentBridgeV1 | undefined {
    const bridge = this.ctx.get('agentBridgeV1', false)
    if (bridge?.version !== 1 || (provider && !bridge.describe(provider))) return
    return bridge
  }
  resolveSelection(provider: string, models: readonly string[], preference?: string) {
    if (route(provider) === 'dsh') return preference || models[0]
    return this.bridge(provider)?.resolveSelection(provider, models, preference)
  }
  async canDispatch(provider: string, sid: string) {
    if (route(provider) === 'dsh') return true
    try {
      const bridge = this.bridge(provider)
      if (!bridge) return false
      // Bring an idle, blank DSH session back into the host directory before
      // asking Bridge to distinguish "not yet bound" from a missing session.
      // The web client declares the same Cordis key with a different type.
      const sessions = this.ctx.sessions as unknown as SessionStore
      if (!sessions.get(sid as SessionId)) {
        await this.agent(sid)
        if (this.bridge(provider) !== bridge) return false
      }
      // Only the instance that checked the binding can authorize this dispatch.
      return (await bridge.canDispatch(provider, sid)) && this.bridge(provider) === bridge
    } catch {
      return false
    }
  }
  defaultModel() {
    return this.ctx.agentDefaultModel.currentSelection()
  }
  async catalog(): Promise<Catalog> {
    const { workspaceRegistry: ws, sessionController: ctrl } = this.ctx
    const { items } = await ctrl.list({}, this.signal)
    const dirs = workspaceDirectories(ws)
    const owner = new Map(dirs.flatMap((w) => w.sessionIds.map((id) => [id, w.id] as const)))
    const bridge = this.bridge()
    const providers: Catalog['providers'] = this.ctx.llm.listProviders().map((p) => {
      const row = { id: p.id, name: p.name || p.id }
      if (route(p.id) === 'dsh') return { ...row, engine: 'dsh' }
      const info = bridge?.describe(p.id)
      return info
        ? { ...row, engine: info.engine }
        : { ...row, unavailable: '请启用 Agent Bridge 并检查内核配置' }
    })
    const directory = new Map(providers.map((p) => [p.id, p]))
    const sessions = items.map((r) => {
      const proj = r.projections?.values as
        | {
            title?: { title?: string } | string
            modelSelection?: { next?: { provider: string; model: string } }
          }
        | undefined
      const selection = proj?.modelSelection?.next ?? this.ctx.agents.get(r.sessionId)?.model.current()
      const provider = selection?.provider ?? ''
      const info = directory.get(provider)
      const unavailable =
        route(provider) !== 'dsh' && !info ? '外部内核未连接，请检查 Agent Bridge' : info?.unavailable
      const title = typeof proj?.title === 'string' ? proj.title : proj?.title?.title
      return {
        id: r.sessionId,
        wid: owner.get(r.sessionId) ?? dirs.find((d) => d.path === r.cwd)?.id ?? '',
        title: title || '会话 ' + r.sessionId.slice(-8),
        provider,
        ...(info?.engine && { engine: info.engine }),
        ...(unavailable && { unavailable }),
        model: selection?.model ?? '',
        running: r.running,
        blank: r.blank,
        archived: ws.archivedSessionIds.includes(r.sessionId),
        pending: 0,
        child: r.origin === 'subagent',
      }
    })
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
      providers,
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
    let model: string | undefined
    if (provider) {
      const bridge =
        route(provider) === 'dsh'
          ? undefined
          : need(this.bridge(provider), '请先连接对应的 Agent Bridge 内核')
      if (bridge) {
        const models = await this.models(provider)
        need(this.bridge(provider) === bridge, '外部内核已断开，请重新连接')
        model = bridge.resolveSelection(provider, models, q.model)
      } else {
        model = q.model || (await this.models(provider))[0]
      }
      await this.ctx.llm.resolveCallConfig({
        provider,
        model: need(model, '此内核没有可用模型，请检查内核连接和登录状态'),
      })
      if (bridge) need(this.bridge(provider) === bridge, '外部内核已断开，请重新连接')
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
    await this.bridge()?.syncChildren(id)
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
    if (out.status === 'unknown' || out.status === 'cancelled') return out
    try {
      const bridge = this.bridge(provider)
      if (bridge) {
        const verdict = await bridge.verifyTurn(id, messageId, provider)
        if (this.bridge(provider) === bridge) return checkedOutput(out, verdict ?? 'unknown')
      }
    } catch {
      // Unavailable permission evidence must never release external output.
    }
    return checkedOutput(out, 'unknown')
  }
  async receipt(id: string, run: string) {
    const agent = await this.agent(id)
    const events = agent.session.snapshotEvents()
    for (const e of events)
      if (e.type === 'user/message' && e.data.source.kind === 'super-agent-team' && e.data.source.run === run)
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
    const selected = agent.model.current()?.provider
    const target = selected ?? provider
    if (provider && route(selected ?? '') !== route(provider)) return
    if (route(target) !== 'dsh' && !(await this.canDispatch(target, id))) return
    this.signal.throwIfAborted()
    const bound = agent.session.requestHeader()?.config.provider
    if ((bound && route(bound) !== route(target)) || agent.model.current()?.provider !== selected) return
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
