import { ThreadPicker, type Route, type ThreadActions } from './threads.tsx'
import { Choice } from './choice.tsx'
import { useMemo, useState, useSyncExternalStore } from 'react'
import type { ModelDirectory, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { Adapter } from './panel.tsx'
import { agentModelLabel, kernelName, modelChoices, modelGroup, routeFor } from './kernels.ts'

type Props = {
  actions: ThreadActions
  directory: ModelDirectory
  adapter: () => Adapter | undefined
  sid: string
  blank: boolean
  locked: boolean
}

export function KernelPicker({ directory, sid, blank, locked, adapter, actions }: Props) {
  const state = useSyncExternalStore<ModelDirectoryState>(
    (fn) => directory.store.subscribe(fn),
    () => directory.store.getSnapshot(),
  )
  const [destination, setDestination] = useState<Route>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const current = state.current?.provider ?? ''
  const choices = useMemo(() => modelChoices(state.groups), [state.groups])
  const currentKey = JSON.stringify([current, state.current?.model])
  const selected = choices.find((x) => x.id === currentKey)
  const delegated = agentModelLabel(current, state.current?.model ?? '')
  const online = state.groups.some((g) => g.id === current && g.models.length)
  async function change(id: string) {
    const choice = choices.find((x) => x.id === id)
    if (!choice) return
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
    <div className="sat-kernel">
      <Choice
        grouped
        label="选择内核"
        title={state.error || '选择内核与模型 · ' + (selected?.label ?? kernelName(current))}
        value={currentKey}
        disabled={
          locked ||
          pending ||
          state.status === 'selecting' ||
          state.status === 'loading' ||
          (!state.groups.length && !state.failures.length)
        }
        placeholder={
          !current
            ? '选择内核'
            : kernelName(current) +
              (delegated && online
                ? ' · ' + delegated
                : state.status === 'loading'
                  ? ' · 加载中'
                  : '（不可用）')
        }
        onChange={(id) => void change(id)}
        items={[
          ...choices,
          ...state.groups
            .filter((g) => !g.models.length)
            .map((g) => ({
              id: g.id + '-empty',
              disabled: true,
              provider: g.id,
              group: modelGroup(g),
              caption: '暂无可用模型',
              label: kernelName(g.id, g.name) + ' · 暂无可用模型',
            })),
          ...state.failures.map((g) => ({
            id: g.id + '-failed',
            group: modelGroup(g),
            provider: g.id,
            caption: '不可用',
            detail: g.message,
            disabled: true,
            label: kernelName(g.id, g.name) + '（不可用）',
          })),
        ]}
      />
      <ThreadPicker
        sid={sid}
        blank={blank}
        locked={locked}
        actions={actions}
        current={{ provider: current, model: state.current?.model ?? '' }}
        destination={destination}
        reset={() => setDestination(undefined)}
      />
      {error && (
        <span role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  )
}
