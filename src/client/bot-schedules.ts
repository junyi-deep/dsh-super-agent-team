import type { Context } from '@deepseek-ai/cordis'
import type { Overview } from '../shared/overview.ts'

// The host Schedule plugin is optional. Its own session badge uses this
// projection of schedule/catalog, not the creator or delivery history.
type Entry = {
  id: string
  title: string
  status: string
  scheduledAt: string
  target?: { kind: string; sessionId?: string }
  sessionId?: string
  executionActive?: boolean
}
type ScheduleRemote = {
  schedule: { catalog(): Promise<{ ok: true; value: Entry[] } | { ok: false }> }
  $on(event: 'schedule/changed', listener: () => void): () => void
}
type NativeTask = { sid: string; id: string; title: string; at: number; active: boolean }
type Catalog = { tasks: NativeTask[]; failed: boolean }
const empty: Catalog = { tasks: [], failed: false }

export function activeSchedules(entries: readonly Entry[]): NativeTask[] {
  return entries.flatMap(({ id, title, status, scheduledAt, target, sessionId, executionActive }) => {
    // Older host catalogs store the destination directly on the entry.
    const sid = target ? target.sessionId : sessionId
    if (status !== 'active' || !sid || (target && !['session', 'new_once'].includes(target.kind))) return []
    const at = Date.parse(scheduledAt)
    if (!Number.isFinite(at)) return []
    return [{ sid, id, title, at, active: !!executionActive }]
  })
}

export function botTimers(native: NativeTask[], timers: Overview['timers'], tid: string, sid: string) {
  return [
    ...native.filter((item) => item.sid === sid).map((item) => ({ ...item, source: 'DSH' as const })),
    ...(timers ?? [])
      .filter((item) => item.tid === tid)
      .map((item) => ({ ...item, source: '工作流' as const })),
  ].sort((a, b) => a.at - b.at)
}

// Only issue a read while a chat rail is mounted. Never keep the Host's
// instruction text, or let a slower read overwrite a pause, removal or reset.
export function createBotSchedules(ctx: Context) {
  const listeners = new Set<() => void>()
  let remote: ScheduleRemote | undefined
  let serial = 0
  let state = empty
  const publish = (value: Catalog) => {
    state = value
    for (const listener of listeners) listener()
  }
  const refresh = async () => {
    const id = ++serial
    if (!remote || !listeners.size) return
    try {
      const result = await remote.schedule.catalog()
      if (id !== serial) return
      publish(
        result.ok ? { tasks: activeSchedules(result.value), failed: false } : { tasks: [], failed: true },
      )
    } catch {
      if (id === serial) publish({ tasks: [], failed: true })
    }
  }
  ctx.inject(['remote.schedule'], (scope) => {
    const api = scope.remote as unknown as ScheduleRemote
    remote = api
    const off = api.$on('schedule/changed', () => void refresh())
    scope.on('connection/reset', () => {
      publish(empty)
      void refresh()
    })
    scope.effect(() => () => {
      off()
      if (remote === api) {
        remote = undefined
        serial++
        publish(empty)
      }
    })
    void refresh()
  })
  return {
    refresh,
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) void refresh()
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          serial++
          state = empty
        }
      }
    },
  }
}

export type BotSchedules = ReturnType<typeof createBotSchedules>
