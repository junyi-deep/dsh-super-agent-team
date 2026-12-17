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
  start: (draft: string) => boolean
  open: (id: string, team?: string) => void
}

// The planning response is a proposal. Wait for the host's atomic commit
// before presenting the actual outcome in the native composer dock.
export function PlanNotice({ remote, sid, running, onBoard, start, open }: Props) {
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
  const action = result.retryDraft ? '填回编队指令' : result.leader ? '查看会话' : '查看编排'
  return (
    <div className="sat sat-notice" role="status">
      <Action
        className="sat-notice-body"
        title={result.note + ' · ' + action}
        onClick={() => {
          if (result.retryDraft) {
            if (start(result.retryDraft)) set(undefined)
            else set({ ...result, note: '无法填入指令。请确认输入框可用且没有草稿或附件。' })
            return
          }
          if (result.leader) open(result.leader)
          else open(sid, result.id ?? '')
          set(undefined)
        }}
      >
        <Glyph name={result.ok ? 'check' : 'failed'} solid={result.ok} />
        <span>{result.note}</span>
        {action}
        <Glyph name="arrow" />
      </Action>
      <IconAction name="close" label={result.leader ? "收起本次消息回执" : "收起本次编排结果"} onClick={() => set(undefined)} />
    </div>
  )
}
