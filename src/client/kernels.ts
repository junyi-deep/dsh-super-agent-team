import type {
  ModelCatalogSelection,
  ModelProviderGroup,
} from '@deepseek-ai/dsh-api-settings-controller/types'
import { engines, names, engine } from '../shared/schema.ts'

export interface Health {
  id: string
  name: string
  version: string | null
  checking?: boolean
  state: 'saved-unverified' | 'ready' | 'auth-required' | 'unavailable' | 'incompatible'
  probe: { agentInfo?: { version: string } | null }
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
    { id: 'dsh', name: 'DSH', status: native ? '有可选模型' : '无可选模型', version },
    ...Array.from(ids, (id) => {
      const agent = health?.find((p) => p.id === id)
      const provider = 'acp-' + id
      const group = groups.find((g) => g.id === provider)
      const status = agent?.checking
        ? '检查中'
        : agent
          ? states[agent.state]
          : !installed
            ? '适配器未连接'
            : health && !group
              ? '未配置'
              : '状态未知'
      return {
        id: provider,
        name: kernelName(provider, agent?.name || group?.name),
        status,
        version: agent?.probe.agentInfo?.version || agent?.version || '—',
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
