import type { SessionResources } from '../shared/bridge-session.ts'

type Entry = { runtime: WeakRef<object>; provider: string; current: () => boolean; data: SessionResources }
function valid(x: unknown): x is string {
  return (
    typeof x === 'string' &&
    x.length <= 160 &&
    !x.includes('//') &&
    !/^(?:sk-|gh[pousr]_|AKIA|eyJ[\w-]+\.)/i.test(x) &&
    /^[\p{L}\p{N}_@.($:][\p{L}\p{M}\p{N}_.:@+ /()$-]*$/u.test(x)
  )
}
const names = (list: unknown[]) => [...new Set(list.slice(0, 512).filter(valid))].sort()
const states = new Set([
  'connected',
  'failed',
  'needs-auth',
  'disabled',
  'pending',
  'ready',
  'starting',
  'cancelled',
  'authenticationRequired',
  'unknown',
])

// Nothing here is used to authorize an action. Keep only the visible names,
// never the original notification, recursively nested metadata or tool args.
export class BridgeResources {
  private entries = new Map<string, Entry>()
  observe(
    sid: string,
    provider: string,
    runtime: object,
    current: () => boolean,
    update: {
      _meta?: Record<string, unknown>
      sessionUpdate?: string
      availableCommands?: { name: string }[]
    },
  ) {
    const raw = update._meta?.['dsh/resources']
    const commands =
      update.sessionUpdate === 'available_commands_update' && Array.isArray(update.availableCommands)
        ? update.availableCommands
        : undefined
    if (!commands && (!raw || typeof raw !== 'object')) return
    const entry = this.entries.get(sid)
    const data: SessionResources =
      entry?.runtime.deref() === runtime && entry.provider === provider ? { ...entry.data } : {}
    const item = (raw ?? {}) as Record<string, unknown>
    if (commands) {
      const skillNames = commands
        .map((x) => x?.name)
        .filter((x) => typeof x === 'string' && /^(\$|skill:)/.test(x))
      if (provider === 'acp-codex' || skillNames.length)
        data.skills = names(skillNames.map((s) => s.replace(/^(\$|skill:)/, '')))
    }
    for (const key of ['agents', 'hooks', 'skills'] as const) {
      if (Array.isArray(item[key])) data[key] = names(item[key])
    }
    if (valid(item.hookEvent)) data.observed = names([item.hookEvent, ...(data.observed ?? [])])
    if (Array.isArray(item.mcp))
      data.mcp = item.mcp
        .slice(0, 256)
        .filter((m) => valid(m?.name))
        .map((m) => ({ name: String(m.name), status: states.has(m.status) ? String(m.status) : 'unknown' }))
    this.entries.delete(sid)
    if (this.entries.size >= 128) this.entries.delete(this.entries.keys().next().value!)
    this.entries.set(sid, { provider, runtime: new WeakRef(runtime), current, data })
  }
  read(sid: string, provider: string): SessionResources {
    const entry = this.entries.get(sid)
    if (!entry || entry.provider !== provider) return {}
    if (entry.runtime.deref() && entry.current()) return entry.data
    this.entries.delete(sid)
    return {}
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeResources: BridgeResources
  }
}
