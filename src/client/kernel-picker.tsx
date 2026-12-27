import { NativeSession } from './native-session.tsx'
import { ThreadPicker, type Route, type ThreadActions } from './threads.tsx'
import { Choice } from './choice.tsx'
import { IconAction } from './glyph.tsx'
import { useMemo, useState, useSyncExternalStore } from 'react'
import type { ModelDirectory, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { Adapter } from './kernels.ts'
import { agentModelLabel, kernelChoices, kernelName, routeFor } from './kernels.ts'

type Props = {
  settings: () => void
  actions: ThreadActions
  directory: ModelDirectory
  adapter: () => Adapter | undefined
  sid: string
  blank: boolean
  locked: boolean
}

export function KernelPicker({ directory, sid, blank, locked, adapter, actions, settings }: Props) {
  const state = useSyncExternalStore<ModelDirectoryState>(
    (fn) => directory.store.subscribe(fn),
    () => directory.store.getSnapshot(),
  )
  const [destination, setDestination] = useState<Route>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const current = state.current?.provider ?? ''
  const choices = useMemo(() => kernelChoices(state.groups, state.failures), [state.groups, state.failures])
  const currentKey = JSON.stringify([current, state.current?.model])
  const selected = choices.find((x) => x.id === currentKey)
  const delegated = agentModelLabel(current, state.current?.model ?? '')
  const online = state.groups.some((g) => g.id === current && g.models.length)
  const scanning = state.status === 'loading' || state.status === 'idle'
  const offline = !scanning && ((current.startsWith('acp-') && !online) || !choices.some((x) => 'model' in x))
  const switching = pending || state.status === 'selecting'
  async function change(id: string) {
    const choice = choices.find((x) => x.id === id)
    if (!choice || !('model' in choice)) return
    const model = state.groups
      .find((g) => g.id === choice.provider)
      ?.models.find((m) => m.id === choice.model)
    const target = routeFor(state.groups, choice.provider, {
      provider: choice.provider,
      model: choice.model,
      reasoningEffort: model?.reasoning?.defaultEffort,
    })
    if (!target || pending || locked) return
    const kernel = (id: string) => (id.startsWith('acp-') ? id : 'dsh')
    if (!blank && current && kernel(current) !== kernel(choice.provider)) {
      setDestination({ provider: choice.provider, model: choice.model })
      return
    }
    setPending(true)
    setError('')
    try {
      const acp = adapter()
      // The adapter can change a blank session without rewriting the profile.
      // Established conversations need the native picker flow for handoff.
      const reply =
        blank && acp ? await acp.selectBlankSessionModel(sid, target) : await directory.select(target)
      if (!reply.ok) setError(reply.error?.message || '切换失败，请检查内核连接')
    } catch {
      setError('切换失败，请检查内核连接')
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="sat-kernel" aria-busy={scanning || switching}>
      <Choice
        grouped
        label="选择内核"
        title={
          scanning
            ? '正在读取本机内核与模型'
            : switching
              ? '正在切换模型'
              : state.error || '选择内核与模型 · ' + (selected?.label ?? kernelName(current))
        }
        value={currentKey}
        disabled={locked || switching || scanning || !choices.length}
        placeholder={
          scanning
            ? '读取内核中…'
            : switching
              ? '正在切换…'
              : offline && !current
                ? '暂无可用模型'
                : !current || (blank && !current.startsWith('acp-') && !online && !offline)
                  ? '选择内核'
                  : kernelName(current) + (delegated && online ? ' · ' + delegated : '（不可用）')
        }
        onChange={(id) => void change(id)}
        items={choices}
      />
      {(offline || error) && !switching && (
        <IconAction name="设置" label="检查内核连接或重新扫描" onClick={settings} />
      )}
      <ThreadPicker
        sid={sid}
        blank={blank}
        locked={locked}
        actions={actions}
        current={{ provider: current, model: state.current?.model ?? '' }}
        destination={destination}
        reset={() => setDestination(undefined)}
      />
      {!blank && current.startsWith('acp-') && (
        <NativeSession
          key={sid + ':' + current}
          sid={sid}
          provider={current}
          locked={locked}
          actions={actions}
        />
      )}
      {error && (
        <span role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  )
}
