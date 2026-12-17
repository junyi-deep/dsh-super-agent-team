import { useEffect, useState } from 'react'
import type { TeamRemote } from '../shared/remote.ts'
import type { Snapshot } from '../shared/schema.ts'
import { Canvas } from './canvas.tsx'
import type { OpenTeam } from './desk.tsx'
import { participant } from './presentation.ts'

// The same Canvas as the conversation's 编排 view. Resolve the full team
// only while this view is visible. The overview is deliberately lossy.
export function BotMap({
  remote,
  sid,
  tid,
  open,
}: {
  remote: TeamRemote
  sid: string
  tid: string
  open: OpenTeam
}) {
  const [state, update] = useState<Snapshot>()
  const [failed, error] = useState(false)
  useEffect(() => {
    let live = true
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result = await remote.snapshot({}, abort.signal)
        if (!live) return
        if (!result.ok) throw result.error
        update(result.value)
        error(false)
      } catch {
        if (live) error(true)
      }
      if (live) timer = setTimeout(read, 2400)
    }
    void read()
    return () => {
      live = false
      clearTimeout(timer)
      abort.abort()
    }
  }, [remote, sid, tid])
  const team = state?.data.teams.find((t) => t.id === tid && t.leader === sid)
  if (!state || failed || !team)
    return (
      <p className="sat-chat-status" role="status">
        {failed ? '画布加载失败，正在重试…' : state ? '主控已变化，请重新选择' : '正在加载成员图…'}
      </p>
    )
  const row = (id: string) => state.sessions.find((r) => r.id === id)
  const dir = (id: string) => state.workspaces.find((w) => w.id === id)?.title ?? '不可用'
  return (
    <div className="sat sat-map sat-bot-map">
      <div className="sat-inner">
        <div className="sat-team">
          <Canvas
            remote={remote}
            open={(id) => open(id)}
            team={team}
            row={row}
            dir={dir}
            who={(id) => participant(id, team.members, row, dir)}
            includeRoster
            inspectingMember={false}
            active=""
            inspect={(id, page) =>
              open(
                sid,
                tid,
                false,
                page === '任务详情'
                  ? { task: id }
                  : { member: id, page: page === '会话请求' ? 'approvals' : 'members' },
              )
            }
            approve={(task) =>
              open(
                sid,
                tid,
                false,
                task.phase === 'waiting' || row(task.sid)?.pending
                  ? { member: task.sid, page: 'approvals' }
                  : { task: task.id },
              )
            }
            empty={<p>暂无成员</p>}
          />
        </div>
      </div>
    </div>
  )
}
