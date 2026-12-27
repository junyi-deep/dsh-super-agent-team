// A browser can reconnect to different DSH installations on the same origin.
// A host-issued owner key keeps private drafts out of another owner's desk.
// Only monotonic read markers survive closing the window. Text stays tab-local.
export type DeskStorage = {
  get<T>(parts: string[]): T | undefined
  set(parts: string[], value: unknown): void
  markRead(wid: string, tid: string, mid: string, version: number): boolean
  readVersion(wid: string, tid: string, mid: string): number
  watches(key: string | null): boolean
}
type Cache = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const ttl = 12 * 3600_000
function browserStore(persistent: boolean) {
  try {
    return persistent ? window.localStorage : window.sessionStorage
  } catch {
    return undefined
  }
}
export function deskStorage(
  owner: string | undefined,
  ephemeral: Cache | undefined = browserStore(false),
  persistent: Cache | undefined = browserStore(true),
  now: () => number = Date.now,
): DeskStorage {
  const prefix = 'sat.desk.v2.' + JSON.stringify(owner || '') + '.'
  const memory = new Map<string, string | null>()
  const key = (parts: string[]) => prefix + JSON.stringify(parts)
  const store = (parts: string[]) => (owner ? (parts[0] === 'read' ? persistent : ephemeral) : undefined)
  function set(parts: string[], value: unknown) {
    const k = key(parts)
    const payload = value === undefined ? null : JSON.stringify({ value, at: now() })
    const destination = store(parts)
    if (destination) {
      try {
        if (payload === null) destination.removeItem(k)
        else destination.setItem(k, payload)
        memory.delete(k)
        return
      } catch {
        /* Storage disabled or full. Keep this view usable. */
      }
    }
    memory.set(k, payload)
  }
  function get<T>(parts: string[]): T | undefined {
    const k = key(parts)
    try {
      const raw = memory.has(k) ? memory.get(k) : store(parts)?.getItem(k)
      if (!raw) return
      const entry = JSON.parse(raw)
      if (!Number.isFinite(entry?.at) || (parts[0] !== 'read' && now() - entry.at >= ttl)) {
        set(parts, undefined)
        return
      }
      return entry.value as T
    } catch {
      return undefined
    }
  }
  function readVersion(wid: string, tid: string, mid: string) {
    const version = get<number>(['read', wid, tid, mid])
    return version && Number.isSafeInteger(version) && version > 0 ? version : 0
  }
  return {
    get,
    set,
    readVersion,
    markRead(wid, tid, mid, version) {
      if (!wid || !tid || !mid || !Number.isSafeInteger(version) || version <= readVersion(wid, tid, mid))
        return false
      set(['read', wid, tid, mid], version)
      return true
    },
    watches: (k) => !k || k.startsWith(prefix + '["read",'),
  }
}
