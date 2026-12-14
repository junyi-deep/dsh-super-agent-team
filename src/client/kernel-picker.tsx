import { Choice } from './choice.tsx'
import { useState, useSyncExternalStore } from 'react'
import type { ModelDirectory, ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { Adapter } from './panel.tsx'
import { kernelName, routeFor } from './kernels.ts'

type Props = {
  directory: ModelDirectory
  adapter: () => Adapter | undefined
  sid: string
  blank: boolean
  locked: boolean
}

export function KernelPicker({ directory, sid, blank, locked, adapter }: Props) {
  const state = useSyncExternalStore<ModelDirectoryState>(
    (fn) => directory.store.subscribe(fn),
    () => directory.store.getSnapshot(),
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const current = state.current?.provider ?? ''
  async function change(id: string) {
    const target = routeFor(state.groups, id)
    if (!target || pending || locked) return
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
        label="选择内核"
        title={state.error || '选择内核'}
        value={current}
        disabled={
          locked ||
          pending ||
          state.status === 'selecting' ||
          state.status === 'loading' ||
          !state.groups.length
        }
        placeholder={current ? kernelName(current) + '（不可用）' : '选择内核'}
        onChange={(id) => void change(id)}
        items={[
          ...state.groups.map((g) => ({ id: g.id, label: kernelName(g.id, g.name) })),
          ...state.failures.map((g) => ({
            id: g.id + '-failed',
            disabled: true,
            label: kernelName(g.id, g.name) + '（不可用）',
          })),
        ]}
      />
      {error && (
        <span role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  )
}
