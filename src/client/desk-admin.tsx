import type { Snapshot, Result } from '../shared/schema.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { IntakeSettings } from './intake.tsx'
import { Projects } from './projects.tsx'

type Props = {
  data: Snapshot
  remote: TeamRemote
  refresh: () => Promise<void>
  tid?: string
  mid?: string
  tab?: 'projects' | 'intake'
}
export function DeskAdmin({ data, remote, refresh, tid, mid, tab }: Props) {
  const revision = data.data.revision
  async function save(call: ReturnType<TeamRemote['command']>): Promise<Result> {
    const r = await call
    if (!r.ok) throw Error('无法连接 DSH，请重试')
    if (!r.value.ok) throw Error(r.value.note)
    // An issued credential must be shown even when the next read fails.
    await refresh().catch(() => {})
    return r.value
  }
  if (tab === 'intake')
    return (
      <IntakeSettings
        tid={tid}
        mid={mid}
        data={data.data}
        send={(value) => save(remote.desk({ action: 'intake', value, revision }))}
      />
    )
  return (
    <Projects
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
