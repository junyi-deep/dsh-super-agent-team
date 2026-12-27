import type { Overview } from '../shared/overview.ts'
import { SeatBar, onSeatsChanged } from './seat-bar.tsx'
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
  const [board, setBoard] = useState<Overview>()
  const tid = result?.vacancies?.length ? result.id : undefined
  useEffect(() => {
    if (!tid || onBoard) return
    let seq = 0
    const load = async () => {
      const n = ++seq
      const res = await remote.overview({}).catch(() => null)
      if (n !== seq || !res?.ok) return
      const team = res.value.teams.find((t) => t.id === tid)
      setBoard(res.value)
      if (!team?.vacancies?.length)
        set(
          team ? { id: tid, ok: true, note: '已补齐 · 现有 ' + team.members.length + ' 名成员' } : undefined,
        )
    }
    const stop = onSeatsChanged(() => void load())
    void load()
    return () => {
      seq++
      stop()
    }
  }, [tid, remote, onBoard])
  const team = board?.teams.find((t) => t.id === tid)
  if (!result || onBoard || running) return null
  const action = result.retryDraft ? '填回编队指令' : result.leader ? '查看会话' : '查看编排'
  return (
    <div className="sat sat-notice" role="status">
      <Action
        className="sat-notice-body"
        title={
          (team?.vacancies?.length ? '尚缺 ' + team.vacancies.map((v) => v.role).join('、') : result.note) +
          ' · ' +
          action
        }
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
        <span>{team?.vacancies?.length ? '小队已建立 · ' + team.members.length + ' 人' : result.note}</span>
        {action}
        <Glyph name="arrow" />
      </Action>
      <IconAction
        name="close"
        label={result.leader ? '收起本次消息回执' : '收起本次编排结果'}
        onClick={() => set(undefined)}
      />
      {board && team && (
        <SeatBar team={team} sessions={board.sessions} workspaces={board.workspaces} remote={remote} />
      )}
    </div>
  )
}
