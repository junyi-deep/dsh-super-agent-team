import type { Snapshot, Result } from '../shared/schema.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { Projects } from './projects.tsx'

type Props = {
  templates?: boolean
  data: Snapshot
  remote: TeamRemote
  refresh: () => Promise<void>
  tid?: string
  mid?: string
}
export function DeskAdmin({ data, remote, refresh, tid, mid, templates }: Props) {
  const revision = data.data.revision
  async function save(call: ReturnType<TeamRemote['command']>): Promise<Result> {
    const r = await call
    if (!r.ok) throw Error('无法连接 DSH，请重试')
    if (!r.value.ok) throw Error(r.value.note)
    await refresh()
    return r.value
  }
  return (
    <Projects
      templates={templates}
      data={data}
      tid={tid}
      mid={mid}
      send={async (value) => {
        await save(remote.desk({ action: 'project', value, revision }))
      }}
      command={async (q) => {
        await save(remote.command({ ...q, revision }))
      }}
    />
  )
}
