import type {
  ModelCatalogFailure,
  ModelCatalogSelection,
  ModelProviderGroup,
} from '@deepseek-ai/dsh-api-settings-controller/types'
import { probeQueue } from '../shared/probes.ts'
import { chineseEffortName } from './effort-labels.ts'
import type { LocalAgent } from '../shared/bridge-remote.ts'
import { engines, names, engine, type Engine } from '../shared/schema.ts'

export interface Health {
  id: string
  name: string
  version: string | null
  checking?: boolean
  command?: string
  executable?: boolean
  unavailableReason?: string
  local?: LocalAgent
  state: 'saved-unverified' | 'ready' | 'auth-required' | 'unavailable' | 'incompatible'
  probe: {
    message?: string
    phase?: string | null
    failureKind?: string
    agentInfo?: { version: string } | null
  }
}

type Reply<T> = { ok: true; value: T } | { ok: false; error?: { message: string } }
export type Adapter = HealthAdapter & {
  selectBlankSessionModel: (id: string, target: ModelCatalogSelection) => Promise<Reply<void>>
}

export interface HealthAdapter {
  health(
    request: { recheck: false } | { recheck: true; agentId: string },
  ): Promise<{ ok: true; value: { providers: Health[] } } | { ok: false }>
}

const states = {
  'saved-unverified': '未验证',
  ready: '可用',
  'auth-required': '需要登录',
  unavailable: '不可用',
  incompatible: '版本不兼容',
}

export function kernelName(id: string, name?: string) {
  if (!id.startsWith('acp-')) return name ? 'DSH · ' + name : 'DSH'
  const key = engine(id)
  return key === 'external' ? name || id.slice(4) : names[key]
}

// ACP routing identities delegate selection to the agent. They need not
// appear among the agent's selectable model ids.
export function agentModelLabel(provider: string, model: string) {
  if (!provider.startsWith('acp-')) return
  if (model === 'dsh-acp:current-config') return '跟随 Agent 设置'
  if (model === 'dsh-acp:agent-managed') return '由 Agent 管理'
}

export function routeFor(
  groups: readonly ModelProviderGroup[],
  provider: string,
  preferred?: ModelCatalogSelection,
) {
  const group = groups.find((g) => g.id === provider)
  const saved = preferred?.provider === provider && group?.models.find((m) => m.id === preferred.model)
  if (saved) return preferred
  const model = group?.models[0]
  if (!model) return
  const reasoningEffort = model.reasoning?.defaultEffort
  return { provider, model: model.id, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

export function connectionAction(agent: Health) {
  if (agent.checking || !agent.executable || agent.local?.found === false || agent.unavailableReason) return
  switch (agent.state) {
    case 'saved-unverified':
      return '尝试连接'
    case 'unavailable':
      return '尝试重连'
    case 'auth-required':
      return '登录后重试'
    case 'ready':
      return '重新验证'
  }
}

function healthStatus(agent: Health) {
  if (agent.checking) return '检查中'
  if (agent.unavailableReason === 'agent-retired') return '已停用'
  if (agent.state === 'incompatible') return states.incompatible
  if (agent.local?.found === false) return '未找到 ' + agent.local.cli
  if (agent.executable === false) return agent.command === 'opencode' ? '未找到 opencode' : '未找到启动命令'
  if (agent.state === 'saved-unverified' && agent.executable) return '已检测到，待连接'
  if (agent.state === 'unavailable' && agent.executable) return '连接失败'
  return states[agent.state]
}

// A mount reads the startup probes. Only a user rescan or a per-row retry
// invalidates the upstream cache. Never launch arbitrary custom profiles in bulk.
export async function scanHealth(
  acp: HealthAdapter,
  scan: () => Promise<LocalAgent[]>,
  target?: string | true,
  progress?: (rows: Health[]) => void,
  active = () => true,
) {
  const [health, local] = await Promise.all([acp.health({ recheck: false }), scan()])
  if (!health.ok) throw new Error('无法读取 ACP 状态')
  const agents: Health[] = health.value.providers.map((agent) => ({
    ...agent,
    local: local.find((row) => row.id === agent.id),
  }))
  if (!target) return { agents }
  const selected = agents.filter((agent) => {
    if (!connectionAction(agent)) return false
    if (target !== true) return agent.id === target
    // A standalone adapter owns its own config and has no satLocalAgents service.
    return (
      agent.local?.found ||
      ['codex-acp', 'claude-agent-acp', 'pi-acp', 'opencode'].includes(agent.command ?? '')
    )
  })
  if (!selected.length && target === true && agents.some((a) => a.checking))
    return { agents, note: '正在进行 ACP 检查，结果将自动更新。' }
  if (!selected.length)
    return {
      agents,
      note:
        target === true
          ? '扫描完成。没有可检查的内核，请查看命令路径和适配器状态。'
          : '状态已变化，未启动连接。请查看最新检测结果。',
    }
  let failed = 0
  let connected = 0
  await probeQueue(
    selected,
    async (current) => {
      const i = agents.indexOf(current)
      agents[i] = { ...current, checking: true }
      progress?.([...agents])
      const checked = await acp.health({ recheck: true, agentId: current.id }).catch(() => undefined)
      const row = checked?.ok && checked.value.providers.find((p) => p.id === current.id)
      if (!row) failed++
      if (row && row.state === 'ready') connected++
      agents[i] = row ? { ...row, local: current.local } : current
      progress?.([...agents])
    },
    active,
  )
  const result = agents.find((agent) => agent.id === target)
  const note =
    target === true
      ? '已检查 ' +
        selected.length +
        ' 个内核，' +
        connected +
        ' 个可用。' +
        (failed ? failed + ' 个未能获取结果。' : '')
      : failed || !result
        ? '无法完成连接检查，请确认适配器和设置权限后重试。'
        : result.name + ' · ' + healthStatus(result)
  return { agents, note, connected: connected > 0 }
}

export function diagnostics(agent: Health) {
  const lines = []
  if (agent.local?.path) lines.push(agent.local.path)
  if (agent.local?.found === false) {
    lines.push('未找到可执行文件，请确认宿主已安装 ' + agent.local.cli + ' CLI 或配置绝对路径。')
  } else if (agent.state === 'auth-required') {
    lines.push(
      agent.id === 'claude' || agent.local?.cli === 'claude'
        ? '运行 claude auth login 或配置 Claude Code 的 API，再点击「登录后重试」。'
        : '请先在宿主终端登录，再点击「登录后重试」。',
    )
  } else if (agent.state === 'unavailable' || agent.state === 'incompatible') {
    const failure = [agent.probe.phase, agent.probe.failureKind, agent.probe.message].filter(Boolean)
    if (failure.length) lines.push(failure.join(' · '))
    else if (agent.executable === false) lines.push('请检查 ACP 启动命令和宿主 PATH。')
  }
  return lines
}

export function agentRows(
  groups: readonly ModelProviderGroup[],
  health: readonly Health[] | undefined,
  installed: boolean,
  version: string,
) {
  const native = groups.some((g) => !g.id.startsWith('acp-') && g.models.length)
  const ids = new Set([
    ...engines.slice(1),
    ...(health ?? []).map((p) => p.id),
    ...groups.filter((g) => g.id.startsWith('acp-')).map((g) => g.id.slice(4)),
  ])
  return [
    { id: 'dsh', name: 'DSH', status: native ? '有可选模型' : '无可选模型', version, action: undefined },
    ...Array.from(ids, (id) => {
      const agent = health?.find((p) => p.id === id)
      const provider = 'acp-' + id
      const group = groups.find((g) => g.id === provider)
      const status = agent
        ? healthStatus(agent)
        : !installed
          ? '适配器未连接'
          : health && !group
            ? '未配置'
            : '状态未知'
      return {
        id: provider,
        name: kernelName(provider, agent?.name || group?.name),
        status,
        action: agent && connectionAction(agent),
        // The executable for an embedded bridge is Node, not the agent.
        version:
          agent?.local?.found === false || agent?.executable === false
            ? '—'
            : agent?.probe.agentInfo?.version || (!agent?.local && agent?.version) || '—',
      }
    }),
  ]
}

export function providerOption(
  provider: { id: string; name: string; engine?: Engine; unavailable?: string },
  groups?: readonly ModelProviderGroup[],
) {
  const label = kernelName(provider.id, provider.name)
  const models = groups?.find((g) => g.id === provider.id)?.models
  return {
    id: provider.id,
    provider: provider.id,
    engine: provider.engine,
    disabled: !!provider.unavailable,
    label,
    detail:
      provider.unavailable || (models?.length ? models.length + ' 个模型 · ' + models[0]!.name : undefined),
    caption: provider.id.startsWith('acp-') && engine(provider.id) !== 'external' ? '' : provider.name,
  }
}

// Only localize known descriptions. Never change provider model ids, aliases,
// technical capability fields or unrecognised provider-defined text.
const modelCaptions = new Map([
  ['Our most capable and intuitive model.', '综合能力最强，适合复杂任务'],
  [
    'Previous generation model for complex coding and professional work.',
    '上一代模型，适合复杂编程和专业工作',
  ],
  ['Fast, go-to model for coding and everyday work.', '适合日常编程，响应快'],
  ['Efficient model that excels at visual understanding and computer use.', '擅长图像理解和电脑操作'],
  ['Previous generation model for coding and everyday work.', '上一代日常编程模型'],
  ['Legacy model for coding and everyday work.', '早期日常编程模型'],
  ['Fast and affordable model for easier tasks.', '适合简单任务，响应快、费用低'],
  ['Legacy fast model for simpler tasks.', '早期快速模型，适合简单任务'],
])
function modelCaption(text?: string) {
  if (!text) return
  const custom = /^Custom (Opus|Fable|Sonnet|Haiku) model\.?$/i.exec(text)
  return custom ? '自定义 ' + custom[1] + ' 模型' : (modelCaptions.get(text) ?? text)
}

export function modelDetail(model: ModelProviderGroup['models'][number]) {
  const text = model.badge?.text
  const badge = typeof text === 'string' ? text : text?.zh || text?.en
  const levels = model.reasoning?.efforts.map((e) => chineseEffortName(e.id, e.name || e.id)).join(' / ')
  return (
    [
      badge,
      levels ? '推理 · ' + levels : model.reasoning ? '推理' : undefined,
      model.description !== model.name ? modelCaption(model.description) : undefined,
    ]
      .filter(Boolean)
      .join(' · ') || '未声明额外能力'
  )
}

export function modelChoices(groups: readonly ModelProviderGroup[]) {
  return groups.flatMap((group) =>
    group.models.map((model) => {
      const agent = providerOption(group)
      // OpenCode and Pi often return “service/model”. Put the distinguishing
      // model first so a long service name cannot hide every option on mobile.
      const separator = model.name.lastIndexOf('/')
      const split = model.id.includes('/') && separator > 0 && separator < model.name.length - 1
      const caption = split
        ? model.name.slice(separator + 1)
        : model.name.replace(/^Default \(recommended\)$/i, '默认（推荐）')
      const service = split
        ? model.name.slice(0, separator)
        : model.id.includes('/')
          ? model.id.split('/')[0]
          : agent.caption
      const detail = [service && !caption.includes(service) ? service : undefined, modelDetail(model)]
        .filter(Boolean)
        .join(' · ')
      return {
        id: JSON.stringify([group.id, model.id]),
        provider: group.id,
        model: model.id,
        group: modelGroup(group),
        caption,
        detail,
        label: [...new Set([agent.label, model.name, model.id, detail])].join(' · '),
      }
    }),
  )
}

// Keep diagnostics in Settings. Native providers retain their disabled rows.
export function kernelChoices(
  groups: readonly ModelProviderGroup[],
  failures: readonly ModelCatalogFailure[],
) {
  return [
    ...modelChoices(groups),
    ...groups
      .filter((g) => !g.models.length && !g.id.startsWith('acp-'))
      .map((g) => ({
        id: g.id + '-empty',
        disabled: true,
        provider: g.id,
        group: modelGroup(g),
        caption: '暂无可用模型',
        label: kernelName(g.id, g.name) + ' · 暂无可用模型',
      })),
    ...failures
      .filter((g) => !g.id.startsWith('acp-'))
      .map((g) => ({
        id: g.id + '-failed',
        group: modelGroup(g),
        provider: g.id,
        caption: '不可用',
        detail: g.message,
        disabled: true,
        label: kernelName(g.id, g.name) + '（不可用）',
      })),
  ]
}

export function modelGroup(provider: { id: string; name: string }) {
  return provider.id.startsWith('acp-')
    ? { id: provider.id, label: kernelName(provider.id, provider.name) }
    : { id: 'dsh', label: 'DSH' }
}

type ModelItem = {
  id: string
  label: string
  caption?: string
  group?: ReturnType<typeof modelGroup>
  disabled?: boolean
}
export function groupedModels<T extends ModelItem>(
  items: T[],
  selected: string | undefined,
  term: string,
  toggled: ReadonlySet<string>,
) {
  const groups = new Map<string, { label: string; items: T[] }>()
  for (const item of items) {
    if (!item.group) continue
    const { id, label } = item.group
    if (!groups.has(id)) groups.set(id, { label, items: [] })
    groups.get(id)!.items.push(item)
  }
  return Array.from(groups, ([provider, group]) => {
    const id = 'group:' + provider
    const current = group.items.find((x) => x.id === selected)
    const children = term
      ? group.items.filter((x) => [group.label, x.caption, x.label].join(' ').toLowerCase().includes(term))
      : group.items
    const expanded = Boolean(term) || toggled.has(id)
    return {
      id,
      provider,
      label: group.label,
      expanded,
      current: current?.caption,
      children,
      count: children.filter((x) => !x.disabled).length,
    }
  }).filter((g) => g.children.length)
}
