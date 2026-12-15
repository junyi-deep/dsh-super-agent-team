import { useEffect, useRef, useState } from 'react'
import type { Result } from '../shared/schema.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { Glyph, IconAction } from './glyph.tsx'
import { Action } from './action.tsx'

type Props = {
  remote: TeamRemote
  sid: string
  running: boolean
  onBoard: boolean
  open: (id: string, team?: string) => void
}

// The planning response is a proposal. Wait for the host's atomic commit
// before presenting the actual outcome in the native composer dock.
export function PlanNotice({ remote, sid, running, onBoard, open }: Props) {
  const wasRunning = useRef(false)
  const [result, set] = useState<Result>()
  useEffect(() => {
    if (running) {
      wasRunning.current = true
      set(undefined)
      return
    }
    if (!wasRunning.current) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      void remote
        .planNotice({ sid }, ctrl.signal)
        .then((r) => {
          if (!ctrl.signal.aborted && r.ok && r.value) set(r.value)
        })
        .catch(() => {})
    }, 180)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [running, remote, sid])
  if (!result || onBoard || running) return null
  return (
    <div className="sat sat-notice" role="status">
      <Action
        className="sat-notice-body"
        title={result.note + ' · 查看编排'}
        onClick={() => {
          open(sid, result.id ?? '')
          set(undefined)
        }}
      >
        <Glyph name={result.ok ? 'check' : 'failed'} solid={result.ok} />
        <span>{result.note}</span>查看编排
        <Glyph name="arrow" />
      </Action>
      <IconAction name="close" label="收起本次编排结果" onClick={() => set(undefined)} />
    </div>
  )
}
