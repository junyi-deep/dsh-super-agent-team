import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { SlotComponent, StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertRemoteNamespace } from '@deepseek-ai/dsh-typert-protocol'
import type {
  AcpAgentSessionSnapshotView,
  AcpConfigOption,
  AcpConfigSelectValue,
} from '@zaimokuza/dsh-acp-adapter/client'
import type {} from '@zaimokuza/dsh-acp-adapter/remote'

// Match the advertised value AND its English label. A custom agent, model or
// permission profile can have the same name as a built-in mode.
const modes = new Map([
  ['default/manual', '手动确认'],
  ['default/default', '默认'],
  ['acceptedits/accept edits', '自动接受编辑'],
  ['accept-edits/accept edits', '自动接受编辑'],
  ['auto/auto', '自动判断'],
  ['bypasspermissions/bypass permissions', '跳过内核确认'],
  ['plan/plan', '规划'],
  ['build/build', '执行'],
  ['read-only/read-only', '只读'],
  ['workspace-write/workspace access', '工作区访问'],
  ['agent/auto review', '自动审查'],
  ['agent-full-access/full access', '完全访问'],
])

const levels = new Map([
  ['off', '关闭'],
  ['minimal', '极低'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['xhigh', '极高'],
  ['max', '最高'],
])

const settings = new Map([
  ['mode', '模式'],
  ['session mode', '会话模式'],
  ['permission mode', '权限模式'],
  ['approval mode', '审批模式'],
  ['collaboration mode', '协作模式'],
  ['agent', '智能体'],
  ['fast mode', '快速模式'],
  ['ultrafast mode', '极速模式'],
  ['speed', '速度'],
  ['ultracode', '动态工作流'],
  ['ultracode · next: on', '动态工作流 · 下轮开启'],
  ['ultracode · next: off', '动态工作流 · 下轮关闭'],
])

const groups = new Map([
  ['sandbox-modes/Sandbox Modes', '沙箱模式'],
  ['permission-profiles/Permission Profiles', '权限配置'],
])

const descriptions = new Map([
  ['Session permission mode', '当前会话的权限模式'],
  ['Always ask before making changes', '每次修改前都先询问'],
  ['Automatically accept all file edits', '自动接受所有文件编辑'],
  ['Create a plan before making changes', '修改前先制定计划'],
  ['Claude handles permission decisions', '由 Claude 判断是否需要批准'],
  ['Accepts all permissions', '跳过内核工具的权限确认，DSH 工具仍按宿主策略审批'],
  ['Main-thread agent persona', '主会话使用的智能体角色'],
  ['Standard Claude Code agent', 'Claude Code 默认智能体'],
  [
    'Dynamic workflows on every task, at any effort level',
    '适用于所有推理强度，由 Claude 按需调用子代理。',
  ],
  [
    'The default agent. Executes tools based on configured permissions.',
    '默认智能体，按已配置的权限执行工具',
  ],
  ['Plan mode. Disallows all edit tools.', '仅做规划，禁用所有编辑工具'],
  ['Approval and sandboxing preset for the session', '当前会话的审批和沙箱预设'],
  ['Requires approval to edit files and access the internet.', '编辑文件或联网前需要批准'],
  [
    'Edit workspace files; ask before writing outside the workspace or accessing the network.',
    '可编辑工作区文件，写入工作区外或联网前先询问',
  ],
  ['Only ask for actions detected as potentially unsafe', '仅在检测到操作可能不安全时询问'],
  [
    'Unrestricted access to the internet and any file on your computer',
    '可不受限制地联网并访问电脑上的任何文件',
  ],
  ['How Codex collaborates for subsequent turns', 'Codex 在后续对话中的协作方式'],
  ['Plan before making changes', '修改前先制定计划'],
  ['Default speed, normal usage', '默认速度，正常用量'],
  ['The fastest available responses for latency-sensitive work.', '以最快速度响应对延迟敏感的任务'],
  ['Faster responses on supported models', '在支持的模型上加快响应'],
  ['not available on the free plan', '免费套餐不支持'],
  ['requires extra usage to be enabled for this account', '需为此账号开启额外用量'],
  ['not available for the selected model', '所选模型不支持'],
  ['not available on this API provider', '当前 API 提供商不支持'],
  ['disabled by environment configuration', '已被环境配置禁用'],
  ['eligibility could not be verified (network error)', '网络错误，无法验证使用资格'],
  ['not enabled for your organization or API gateway', '组织或 API 网关尚未启用'],
  ['currently unavailable', '当前不可用'],
])

function description(text: string) {
  const speed = /^(\d+(?:\.\d+)?)x speed, increased usage$/.exec(text)
  if (speed) return `速度提升至 ${speed[1]} 倍，用量增加`
  // Claude appends a reason when Fast mode is unavailable.
  return text
    .split(' — ')
    .map((part) => descriptions.get(part) ?? part)
    .join(' — ')
}

function label<T extends { name: string; description?: string | null }>(item: T, name?: string): T {
  if (!name) return item
  return { ...item, name, ...(item.description && { description: description(item.description) }) }
}

function modeName(id: string, name: string) {
  const key = id.toLowerCase()
  const level = levels.get(key)
  if (level && name.toLowerCase() === 'thinking: ' + key) return '推理强度 · ' + level
  return modes.get(key + '/' + name.toLowerCase())
}

function setting(option: AcpConfigOption): AcpConfigOption {
  if (option.category === 'model') return option
  const key = option.id.toLowerCase().replaceAll(/[-_]/g, '')
  const mode =
    option.category === 'mode' ||
    ['mode', 'permissionmode', 'approvalmode', 'collaborationmode'].includes(key)
  const toggle = ['speed', 'fast', 'fastmode', 'ultrafastmode', 'ultracode'].includes(key)
  if (!mode && !toggle && key !== 'agent') return option
  const translated = label(option, settings.get(option.name.toLowerCase()))
  if (translated.type !== 'select') return translated
  const choice = (item: AcpConfigSelectValue) => {
    if (
      item.value === 'permission-profile:' + item.name &&
      item.description === `Use the ${item.name} Codex permission profile.`
    ) {
      return { ...item, description: `使用 Codex 权限配置「${item.name}」` }
    }
    if (mode) return label(item, modeName(item.value, item.name))
    if (toggle) {
      const name = item.name.toLowerCase()
      return label(item, name === 'on' ? '开启' : name === 'off' ? '关闭' : undefined)
    }
    return label(item, item.value === 'default' && item.name === 'Default' ? '默认' : undefined)
  }
  return {
    ...translated,
    options: translated.options.map((entry) =>
      'options' in entry
        ? {
            ...entry,
            name: groups.get(entry.group + '/' + entry.name) ?? entry.name,
            options: entry.options.map(choice),
          }
        : choice(entry),
    ),
  }
}

export function chineseAcpControls(snapshot: AcpAgentSessionSnapshotView): AcpAgentSessionSnapshotView {
  return {
    ...snapshot,
    modes: snapshot.modes?.map((item) => label(item, modeName(item.id, item.name))) ?? null,
    configOptions: snapshot.configOptions?.map(setting) ?? null,
  }
}

type Remote = TypertRemoteNamespace<'dshAcp'>

// The native component owns writes, first-turn guards and reconnection. Only
// its private view of the snapshot stream receives translated display data.
function localizedRemote(remote: Remote) {
  const follow: Remote['agentSessionFollow'] = (...args) => {
    const stream = remote.agentSessionFollow(...args)
    return {
      send: (item) => stream.send(item),
      end: () => stream.end(),
      dispose: () => stream.dispose(),
      async *[Symbol.asyncIterator]() {
        for await (const frame of stream) {
          yield frame.snapshot ? { ...frame, snapshot: chineseAcpControls(frame.snapshot) } : frame
        }
      },
    }
  }
  return new Proxy(remote, {
    get: (source, key) => (key === 'agentSessionFollow' ? follow : Reflect.get(source, key)),
  })
}

const slot = 'conversation.input.left'
const id = 'dsh-acp-agent-control'
const registrant = 'sat-acp-zh'

export function installAcpLocale(ctx: Context) {
  ctx.inject(['locale'], (scope) =>
    scope.slots.inject(slot, () => {
      let current: StoredEntry | undefined
      let release: (() => void) | undefined
      const sync = () => {
        const entries = scope.slots
          .entries(slot)
          .filter((e) => e.options.id === id && e.registrant !== registrant)
        const next =
          /^zh(?:-|$)/i.test(scope.locale.getLocale().active) && entries.length === 1 ? entries[0] : undefined
        if (next === current) return
        current = next
        release?.()
        release = undefined
        if (!next?.inject || next.store || next.children || next.locale !== 'acpActivity') return
        const inject = next.inject as (sessionId: string) => Record<string, unknown>
        release = scope.slots.register(
          {
            name: slot,
            id,
            registrant,
            order: next.options.order,
            priority: (next.options.priority ?? 0) - 1,
            locale: next.locale,
            inject(sessionId) {
              const props = inject(sessionId)
              const remote = props.remote as Remote | undefined
              if (typeof remote?.agentSessionFollow !== 'function') return props
              return { ...props, remote: localizedRemote(remote) }
            },
          },
          next.component as SlotComponent<object>,
        )
      }
      const unsubscribe = scope.slots.subscribe(slot, sync)
      const unwatch = scope.locale.subscribe(sync)
      sync()
      return () => {
        unsubscribe()
        unwatch()
        release?.()
      }
    }),
  )
}
