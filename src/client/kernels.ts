import type {
  ModelCatalogSelection,
  ModelProviderGroup,
} from '@deepseek-ai/dsh-api-settings-controller/types'
import type { LocalAgent } from '../shared/remote.ts'
import { engines, names, engine } from '../shared/schema.ts'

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
  probe: { agentInfo?: { version: string } | null }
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
  return key === 'dsh' ? name || id.slice(4) : names[key]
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

// The upstream health API returns only one row on a targeted check.
// Check eligibility again before launching, then retain all other rows.
export async function scanHealth(acp: HealthAdapter, scan: () => Promise<LocalAgent[]>, target?: string) {
  const [health, local] = await Promise.all([acp.health({ recheck: false }), scan()])
  if (!health.ok) throw new Error('无法读取 ACP 状态')
  const agents = health.value.providers.map((agent) => ({
    ...agent,
    local: local.find((row) => row.id === agent.id),
  }))
  if (!target) return { agents }
  const current = agents.find((row) => row.id === target)
  if (!current || !connectionAction(current))
    return { agents, note: '状态已变化，未启动连接。请查看最新检测结果。' }
  const checked = await acp.health({ recheck: true, agentId: target }).catch(() => undefined)
  const row = checked?.ok && checked.value.providers.find((provider) => provider.id === target)
  if (!row) return { agents, note: '无法完成连接检查，请确认适配器和设置权限后重试。' }
  const result = { ...row, local: current.local }
  return {
    agents: agents.map((agent) => (agent.id === target ? result : agent)),
    note: result.name + ' · ' + healthStatus(result),
    connected: result.state === 'ready',
  }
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
  provider: { id: string; name: string },
  groups?: readonly ModelProviderGroup[],
) {
  const label = kernelName(provider.id, provider.name)
  const models = groups?.find((g) => g.id === provider.id)?.models
  return {
    id: provider.id,
    provider: provider.id,
    label,
    detail: models?.length ? models.length + ' 个模型 · ' + models[0]!.name : undefined,
    caption: provider.id.startsWith('acp-') && engine(provider.id) !== 'dsh' ? '' : provider.name,
  }
}

export function modelDetail(model: ModelProviderGroup['models'][number]) {
  const text = model.badge?.text
  const badge = typeof text === 'string' ? text : text?.zh || text?.en
  const levels = model.reasoning?.efforts.map((e) => e.name || e.id).join(' / ')
  return (
    [
      badge,
      levels ? '推理 · ' + levels : model.reasoning ? '推理' : undefined,
      model.description !== model.name ? model.description : undefined,
    ]
      .filter(Boolean)
      .join(' · ') || '未声明额外能力'
  )
}

export function modelChoices(groups: readonly ModelProviderGroup[]) {
  // Interleave the first choice for each engine before listing extra models.
  // Even a very large OpenCode catalog cannot bury the other agents.
  return groups
    .flatMap((group) =>
      group.models.map((model, order) => {
        const agent = providerOption(group)
        const provider = model.id.includes('/') ? model.id.split('/')[0] : agent.caption
        const caption =
          provider && !model.name.includes(provider) ? provider + ' · ' + model.name : model.name
        const detail = modelDetail(model)
        return {
          id: JSON.stringify([group.id, model.id]),
          provider: group.id,
          model: model.id,
          order,
          caption,
          detail,
          label: [...new Set([agent.label, model.name, model.id, detail])].join(' · '),
        }
      }),
    )
    .sort((a, b) => a.order - b.order)
}
