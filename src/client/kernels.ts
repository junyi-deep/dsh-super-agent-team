import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import { chineseEffortName } from './effort-labels.ts'
import { names, engine, type Engine } from '../shared/schema.ts'

export function kernelName(id: string, name?: string) {
  if (!id.startsWith('acp-')) return name ? 'DSH · ' + name : 'DSH'
  const key = engine(id)
  if (key !== 'external') return names[key]
  // The host adds a transport suffix to every ACP provider. Keep the
  // account and selected protocol when a managed profile already names both.
  const label = name || id.slice(4)
  return label.replace(/^((?:Claude Code|Codex) · (?:ACP|原生)(?: · .+)?) · ACP$/, '$1')
}

// ACP routing identities delegate selection to the agent. They need not
// appear among the agent's selectable model ids.
export function agentModelLabel(provider: string, model: string) {
  if (!provider.startsWith('acp-')) return
  if (model === 'dsh-acp:current-config') return '跟随 Agent 设置'
  if (model === 'dsh-acp:agent-managed') return '由 Agent 管理'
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
    caption: provider.id.startsWith('acp-')
      ? engine(provider.id) === 'external'
        ? label
        : ''
      : provider.name,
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
