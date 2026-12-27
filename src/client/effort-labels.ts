import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'

export function managedCaption(state: ModelDirectoryState) {
  const { current, status, groups, failures } = state
  if (!current?.provider.startsWith('acp-') || status !== 'ready') return
  if (failures.some((group) => group.id === current.provider)) return
  const group = groups.find((g) => g.id === current.provider)
  if (!group?.models.length || group.models.some((m) => m.id === current.model)) return
  if (current.model === 'dsh-acp:current-config') return '跟随内核'
  if (current.model === 'dsh-acp:agent-managed') return '内核管理'
}

const names = new Map([
  ['default', '默认'],
  ['none', '无'],
  ['off', '关闭'],
  ['minimal', '极低'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['xhigh', '极高'],
  ['max', '最高'],
  ['ultra', '超强'],
  ['persistent', '持续推理'],
  ['auto', '自动'],
  ['adaptive', '自适应'],
])

function level(value: string) {
  return value
    .toLowerCase()
    .replace(/[ _-]/g, '')
    .replace(/^extrahigh$/, 'xhigh')
}

// Keep provider-defined captions and opaque ids intact, even when just one
// happens to match a standard level. Pi prefixes its own levels with "Thinking:".
export function chineseEffortName(id: string, name: string) {
  const key = level(id)
  return key === level(name.replace(/^thinking:\s*/i, '')) ? (names.get(key) ?? name) : name
}

export function effortLabels({ current, groups, retainedEffort }: ModelDirectoryState) {
  if (!current) return
  const model = groups.find((g) => g.id === current.provider)?.models.find((m) => m.id === current.model)
  if (!model) return
  const reasoning = model.reasoning
  const active = current.reasoningEffort ?? reasoning?.defaultEffort
  const selected = reasoning?.efforts.find((e) => e.id === active)
  const name = reasoning ? (selected?.name ?? active ?? 'Default') : retainedEffort
  if (!name) return
  const choices: { name: string; zh: string }[] = []
  if (reasoning) {
    // DSH inserts this choice without a wire value. Its built-in zh string
    // is still "Default". DeepSeek hides non-default "off" choices.
    if (!reasoning.defaultEffort) choices.push({ name: 'Default', zh: '默认' })
    const hideOff = ['deepseek-account', 'deepseek-official'].includes(current.provider)
    for (const effort of reasoning.efforts) {
      if (hideOff && effort.id === 'off' && reasoning.defaultEffort !== 'off') continue
      choices.push({ name: effort.name, zh: chineseEffortName(effort.id, effort.name) })
    }
  }
  return { name, zh: chineseEffortName(active ?? 'default', name), choices }
}
