import { useEffect, useState } from 'react'
import type { TeamRemote } from '../shared/remote.ts'
import type { Child } from '../shared/schema.ts'

// A single request per visible session, independent of the number of steps.
export function useDescendants(remote: TeamRemote, sessions: string[], running: string) {
  const [rows, set] = useState<Record<string, Child[] | null>>({})
  const key = JSON.stringify([...new Set(sessions)].sort())
  useEffect(() => {
    const ids: string[] = JSON.parse(key)
    if (!ids.length) return
    let disposed = false,
      timer: ReturnType<typeof setTimeout>
    async function load() {
      if (!document.hidden) {
        const list = ids.slice()
        async function worker() {
          while (!disposed && list.length) {
            const sid = list.shift()!
            let next: Child[] | null = null
            try {
              const res = await remote.command({ action: 'children', sid })
              if (res.ok && res.value.ok) next = res.value.children ?? []
            } catch {}
            if (!disposed)
              set((old) =>
                JSON.stringify(old[sid]) === JSON.stringify(next) ? old : { ...old, [sid]: next },
              )
          }
        }
        await Promise.all([worker(), worker()])
      }
      if (!disposed) timer = setTimeout(load, running ? 8000 : 30000)
    }
    void load()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [remote, key, running])
  return rows
}
