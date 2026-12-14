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
  const known = state.groups.some((g) => g.id === current)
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
      <select
        aria-label="选择内核"
        title={state.error || '选择内核'}
        value={current}
        disabled={
          locked ||
          pending ||
          state.status === 'selecting' ||
          state.status === 'loading' ||
          !state.groups.length
        }
        onChange={(e) => void change(e.target.value)}
      >
        {!known && (
          <option disabled value={current}>
            {current ? kernelName(current) + '（不可用）' : '选择内核'}
          </option>
        )}
        {state.groups.map((g) => (
          <option key={g.id} value={g.id}>
            {kernelName(g.id, g.name)}
          </option>
        ))}
        {state.failures.map((g) => (
          <option key={g.id} disabled value={g.id + '-failed'}>
            {kernelName(g.id, g.name)}（不可用）
          </option>
        ))}
      </select>
      {error && (
        <span role="alert" title={error}>
          {error}
        </span>
      )}
    </div>
  )
}
