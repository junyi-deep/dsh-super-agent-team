import { BridgeResources } from './bridge-resources.ts'
import type {} from './bridge-runtime.ts'
import type { SessionRequest, SessionView } from '../shared/bridge-session.ts'
import { Threads } from './threads.ts'
import { localClaudeUsage } from './claude-usage.ts'
import { link, type Link, type ThreadsRequest } from '../shared/threads.ts'
import { SessionHistory } from './history.ts'
import type { HistoryRequest } from '../shared/history.ts'
import { createRequire } from 'node:module'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type {} from '@deepseek-ai/dsh-typert-registry'
import type {} from '@deepseek-ai/dsh-tools'
import { TypertRemoteService, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import {
  bundleName,
  namespace,
  serviceKey,
  contribution,
  type DefaultModel,
} from '../shared/bridge-remote.ts'
import { fresh, type Result } from '../shared/schema.ts'
import { registerBridgeCapabilities } from './bridge-capabilities.ts'
import { NativeChildren } from './projection.ts'
import { NativeHost, route } from './runtime.ts'
import { localCommands } from './local-commands.ts'
import { unwrapCommand } from '../shared/native-command.ts'
import { boundNativeIds, LiveMailbox } from './live.ts'
import { claudeLive } from './live-claude.ts'
import { codexLive } from './live-codex.ts'
import type { LiveRequest } from '../shared/live.ts'

import { supportsNativeCommands, watchStandalone } from './standalone.ts'

export const name = 'agent-bridge'
export const inject = [
  'typert',
  'storageDomain',
  'tools',
  'subagents',
  'sessions',
  'sessionPersistence',
  'sessionQuery',
  'sessionProjections',
  'workspaceRegistry',
  'sessionController',
  'llm',
  'agents',
  'agentDefaultModel',
]
// Read once at module load so replacing files on disk cannot masquerade as a restarted host.
const pluginVersion = createRequire(import.meta.url)('../../package.json').version as string
class BridgeService extends TypertRemoteService {
  constructor(
    ctx: Context,
    private host: NativeHost,
    private histories: SessionHistory,
    private threadsService: Threads,
    private mailbox: LiveMailbox,
  ) {
    super(ctx, serviceKey, { namespace })
  }
  private owner() {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner' || peer.signal.aborted)
      throw new RemoteError('gateway/invocation-unavailable', 'Workspace owner required', {
        endpoint: namespace,
      })
  }
  async session(request: SessionRequest): Promise<SessionView | null> {
    this.owner()
    const { sid, provider } = request
    const registry = this.ctx.workspaceRegistry
    const allowed = () => {
      const workspace = registry.list().find((w) => w.sessionIds.some((id) => id === sid))
      const key = workspace?.sessionIds.find((id) => id === sid)
      if (!key || registry.archivedSessionIds.includes(key)) return false
      const agent = this.ctx.agents.get(key)
      if (!agent || agent.session.header.origin === 'subagent') return false
      return (agent.session.requestHeader()?.config.provider ?? agent.model.current()?.provider) === provider
    }
    if (!allowed()) return null
    const service = this.ctx.get('agentBridgeChildren', false)
    const sent =
      request.action === 'cancel' ? ((await service?.cancel(sid, request.child)) ?? false) : undefined
    const children = (await service?.list(sid)) ?? []
    if (!allowed()) return null
    return {
      children,
      sent,
      runtime: this.ctx.get('agentBridgeRuntime', false)?.read(sid, provider) ?? null,
      resources: this.ctx.get('agentBridgeResources', false)?.read(sid, provider) ?? {},
    }
  }
  async history(request: HistoryRequest) {
    this.owner()
    return this.histories.run(request)
  }
  async live(request: LiveRequest) {
    this.owner()
    return this.mailbox.run(request)
  }
  async threads(request: ThreadsRequest) {
    this.owner()
    return this.threadsService.run(request)
  }
  async scanAgents() {
    this.owner()
    return this.ctx.get('satLocalAgents')?.scan() ?? []
  }
  async claudeUsage({ sid }: { sid: string }) {
    this.owner()
    const ws = this.ctx.workspaceRegistry
    const workspace = ws.list().find((w) => w.sessionIds.some((id) => id === sid))
    if (!workspace || ws.archivedSessionIds.some((id) => id === sid)) return null
    const agent = this.ctx.agents.get(workspace.sessionIds.find((id) => id === sid)!)
    if (agent?.session.header.origin === 'subagent') return null
    const home = (this.ctx as unknown as { get(name: string): ((dir: string) => string) | undefined }).get(
      'dshHomePath',
    )
    return home
      ? localClaudeUsage(
          home('dsh-acp'),
          sid,
          workspace.id,
          agent?.session.header.cwd ?? ws.environments.mainDirectory(workspace.defaultEnvironmentId),
        )
      : null
  }
  async commandPreview({ sid, provider }: { sid: string; provider: string }) {
    this.owner()
    if (!supportsNativeCommands(this.ctx, provider)) return null
    const ws = this.ctx.workspaceRegistry
    const workspace = ws.list().find((w) => w.sessionIds.some((id) => id === sid))
    if (!workspace || ws.archivedSessionIds.some((id) => id === sid)) return null
    const agent = this.ctx.agents.get(workspace.sessionIds.find((id) => id === sid)!)
    const active = agent?.model.current()?.provider
    if (agent?.session.header.origin === 'subagent' || (active && active !== provider)) return null
    const scope = this.ctx.get('satLocalAgents', false)?.commandScope?.(provider.slice(4))
    // [] retains the live commands returned by this connection. Never guess
    // local directories for a standalone adapter or a customized launch.
    if (!scope || this.ctx.get('agentBridgeV1', false)?.describe(provider)?.engine !== scope.kernel) return []
    return localCommands(
      provider,
      agent?.session.header.cwd ?? ws.environments.mainDirectory(workspace.defaultEnvironmentId),
      undefined,
      scope,
    )
  }
  async hostVersion() {
    this.owner()
    return createRequire(import.meta.url)('@deepseek-ai/dsh-typert-protocol/package.json').version as string
  }
  async setDefault(request: DefaultModel): Promise<Result> {
    this.owner()
    const { provider, model } = request
    const llm = this.ctx.llm
    try {
      if (!(await llm.listModels(provider)).some((m) => m.id === model))
        return { ok: false, note: '模型已不可用，请刷新后重试' }
      const info = await llm.resolveModelInfo(provider, model)
      const reasoningEffort = info.reasoning?.defaultEffort
      const next = { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
      await llm.resolveCallConfig(next)
      await this.ctx.agentDefaultModel.saveSelection(next)
      const current = this.ctx.agentDefaultModel.currentSelection()
      if (current.provider !== provider || current.model !== model)
        return { ok: false, note: '宿主未应用更改，请检查配置写入权限并刷新' }
      return { ok: true, note: '已保存新会话默认内核和模型' }
    } catch {
      return { ok: false, note: '无法保存，请检查模型可用性和宿主配置权限' }
    }
  }
  async snapshot() {
    this.owner()
    return { ...(await this.host.catalog()), data: fresh(), pluginVersion }
  }
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeRemote: BridgeService
  }
}

export async function apply(ctx: Context) {
  ctx.provide('agentBridgeResources', new BridgeResources())
  watchStandalone(ctx)
  const abort = new AbortController()
  ctx.effect(() => () => abort.abort())
  const children = new NativeChildren(ctx, abort.signal)
  const host = new NativeHost(ctx, abort.signal, children)
  registerBridgeCapabilities(ctx, children)
  ctx.on(
    'agent/status',
    ({ agent, status }) => {
      if (status !== 'idle') return
      void children.sync(agent.id)
    },
    { global: true },
  )
  ctx.on(
    'agent/created',
    ({ agent }) => {
      void children.sync(agent.id)
      return undefined
    },
    { global: true },
  )
  const histories = new SessionHistory(ctx, host)
  const links = await ctx.storageDomain.open(
    defineDomain({
      name: 'super_agent_threads',
      version: 1,
      tables: { links: domainTable<string, Link>(link) },
    }),
  )
  ctx.effect(() => () => {
    void links.close()
  })
  const threads = new Threads(ctx, host, abort.signal, links.table('links'))
  const mailbox = new LiveMailbox(
    [claudeLive(), codexLive()],
    (sid) => {
      const registry = ctx.workspaceRegistry
      const workspace = registry.list().find((w) => w.sessionIds.some((id) => id === sid))
      const id = workspace?.sessionIds.find((key) => key === sid)
      if (!workspace || !id || registry.archivedSessionIds.includes(id)) return
      const agent = ctx.agents.get(id)
      if (agent?.session.header.origin === 'subagent') return
      return {
        cwd: agent?.session.header.cwd ?? registry.environments.mainDirectory(workspace.defaultEnvironmentId),
      }
    },
    async () => {
      const home = (ctx as unknown as { get(key: string): ((dir: string) => string) | undefined }).get(
        'dshHomePath',
      )
      if (!home) throw Error('DSH home unavailable')
      return boundNativeIds(home('dsh-acp'))
    },
    abort.signal,
  )
  const fiber = ctx.plugin(
    class extends BridgeService {
      constructor(scope: Context) {
        super(scope, host, histories, threads, mailbox)
      }
    },
  )
  ctx.inject([serviceKey], (scope) =>
    scope.effect(() =>
      scope.typert.register({
        package: bundleName,
        face: 'host',
        schemas: [],
        model: { services: [], events: [], objects: [] },
        invocations: contribution.descriptors,
      }),
    ),
  )
  await fiber
  ctx.on(
    'agent/pre-step',
    async ({ agent, modelSelection, signal, step }, next) => {
      const previous = agent.session.requestHeader()?.config.provider
      if (previous && route(previous) !== route(modelSelection.provider)) {
        ctx.logger.warn('Session kernel is already bound. Use a new session or handoff.')
        return { kind: 'reject' }
      }
      let decision = await next()
      if (decision.kind !== 'enter' || signal.aborted) return decision
      const inputs = decision.messages.filter((m) => m.source.kind === 'user')
      const delegation = inputs.some((item) =>
        item.content.some((c) => c.type === 'text' && /\[\[sat-delegate:[a-f0-9-]{36}\]\]/.test(c.text)),
      )
      const direct = inputs[0]?.source
      if (
        delegation &&
        (step !== 1 ||
          inputs.length !== 1 ||
          !direct ||
          direct.kind !== 'user' ||
          !('rpcId' in direct) ||
          (direct.principal && direct.principal.kind !== 'owner') ||
          String(direct.rpcId).startsWith('sat-command-'))
      )
        throw Error('请将模型委派单独发送，不能混入命令或插话。')
      if (step !== 1) return decision
      const m = inputs[0]
      if (!m || inputs.length !== 1 || m.source.kind !== 'user' || !('rpcId' in m.source)) return decision
      if (m.source.principal && m.source.principal.kind !== 'owner') return decision
      // Keep the namespace through DSH's command and skill matching. Restore
      // the selected spelling only on the addressed, direct user message.
      const first = m.content[0]
      if (typeof m.source.rpcId === 'string' && m.source.rpcId.startsWith('sat-command-')) {
        if (!supportsNativeCommands(ctx, modelSelection.provider) || first?.type !== 'text')
          return { kind: 'reject' }
        const text = unwrapCommand(modelSelection.provider, first.text)
        if (!text) return { kind: 'reject' }
        const content = [{ ...first, text }, ...m.content.slice(1)]
        return {
          ...decision,
          messages: decision.messages.map((item) => (item === m ? { ...m, content } : item)),
        }
      }
      const prepared = await threads.prepare(agent, m, signal, modelSelection)
      if (prepared.extra.length) {
        decision = {
          ...decision,
          messages: decision.messages.flatMap((item) =>
            item === m ? [prepared.input, ...prepared.extra] : [item],
          ),
        }
      }
      return decision
    },
    { global: true },
  )
  ctx.tools.register({
    name: 'super_team_history',
    host: 'independent',
    description:
      'Search prior segments of this session before its handoff. Returns bounded untrusted text [ordinal,role,text] without tools, current segment, or other branches. Use before for earlier messages.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, before: { type: 'integer' } },
      additionalProperties: false,
    },
    output: { schema: { type: 'string' }, render: (_, v) => [{ type: 'text', text: String(v) }] },
    async execute(raw, exec) {
      if (!exec.agent || ctx.agents.get(exec.agent.id) !== exec.agent) return '[]'
      const q = raw as { query?: string; before?: number }
      return threads.recall(exec.agent.id, q.query?.slice(0, 256) ?? '', q.before).catch(() => '[]')
    },
  })
}
