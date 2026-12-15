import { useEffect, useState } from 'react'
import type { TeamRemote } from '../shared/remote.ts'
import type { Row, Snapshot, Team } from '../shared/schema.ts'
import type { WorkflowRequest } from '../shared/workflow.ts'
import { IconAction } from './glyph.tsx'

export type Props = { remote: TeamRemote; open: (sid: string, team?: string) => void }
export type Run = (request: WorkflowRequest) => Promise<boolean>
export type Data = { view: Snapshot; run: Run; open: Props['open'] }
export const stamp = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const localTime = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
export const workspace = (v: Snapshot, wid: string) =>
  v.workspaces.find((w) => w.id === wid)?.title ?? '未知目录'
export const roots = (v: Snapshot) => v.sessions.filter((r) => r.wid && !r.archived && !r.child)
export const sessionOption = (v: Snapshot, r: Row) => ({
  id: r.id,
  label: r.title + ' · ' + workspace(v, r.wid),
  provider: r.provider,
})
export const teamTarget = (v: Snapshot, t: Team) =>
  [t.leader, ...t.members.map((m) => m.sid)].find((sid) => roots(v).some((r) => r.id === sid))
export function Confirm({ label, action }: { label: string; action: () => Promise<boolean> }) {
  const [armed, arm] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => arm(false), 5000)
    return () => clearTimeout(timer)
  }, [armed])
  return (
    <IconAction
      name={armed ? 'check' : 'remove'}
      label={(armed ? '再次点击确认 · ' : '') + label}
      onBlur={() => arm(false)}
      onClick={() => {
        if (armed) void action()
        arm(!armed)
      }}
    />
  )
}
