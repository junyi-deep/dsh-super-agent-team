import type { Context } from '@deepseek-ai/cordis'
import { constants } from 'node:fs'
import { open, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Line } from '../shared/threads.ts'
import { regular, visibleText } from './history-files.ts'

type Kernel = 'codex' | 'claude'
export type NativeSource = { kernel: Kernel; id: string; cwd: string }
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const maxBytes = 192 * 1024 * 1024
const lineLimit = 2 * 1024 * 1024
const object = (item: unknown): item is Record<string, unknown> =>
  !!item && typeof item === 'object' && !Array.isArray(item)

export function nativeProfile(ctx: Context, provider: string) {
  const kernel = provider === 'acp-claude' ? 'claude' : provider === 'acp-codex' ? 'codex' : undefined
  if (kernel && ctx.get('satLocalAgents', false)?.commandScope?.(kernel)?.kernel === kernel) return kernel
}

// Resolve an ID obtained from the host, never a client-provided path. Codex
// uses UUIDv7 and local dates for its rollout location, including across DST.
export async function transcriptPath(source: NativeSource, home = homedir()) {
  const { kernel, cwd, id } = source
  if (!uuid.test(id)) return
  const root = await realpath(home)
  if (kernel === 'claude') {
    const folder = resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-')
    return join(root, '.claude/projects', folder, id + '.jsonl')
  }
  const timestamp = parseInt(id.replaceAll('-', '').slice(0, 12), 16)
  const paths = [0, -1, 1].map((offset) =>
    join(
      root,
      '.codex/sessions',
      new Date(timestamp + offset * 86400000).toISOString().slice(0, 10).replaceAll('-', '/'),
    ),
  )
  for (const path of paths) {
    if ((await realpath(path).catch(() => null)) !== path) continue
    for await (const entry of await opendir(path)) {
      if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('-' + id + '.jsonl'))
        return join(path, entry.name)
    }
  }
}

// Claude does not enforce a per-thread writer lock on all CLI versions.
// Honor the CLI's own live registry, including background sessions, without
// opening peer sockets, invoking tools, or sending any IPC.
export async function activeClaude(id: string, home = homedir(), ownsLiveRuntime = false) {
  let own = ownsLiveRuntime
  const sessions = join(await realpath(home), '.claude/sessions')
  const dir = await opendir(sessions).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!dir) return false
  if ((await realpath(sessions)) !== sessions) {
    await dir.close()
    return true
  }
  for await (const entry of dir) {
    if (!entry.isFile() || !/^\d+\.json$/.test(entry.name)) continue
    const path = join(sessions, entry.name)
    const stat = await regular(path).catch(() => null)
    if (!stat || stat.size > 65536) continue
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
      () => null,
    )
    if (!handle) continue
    try {
      const actual = await handle.stat()
      if (actual.dev !== stat.dev || actual.ino !== stat.ino || actual.size !== stat.size) continue
      const row: unknown = JSON.parse(await handle.readFile('utf8'))
      if (
        !object(row) ||
        row.sessionId !== id ||
        typeof row.pid !== 'number' ||
        !Number.isSafeInteger(row.pid) ||
        row.pid <= 0 ||
        row.pid > 0x7fffffff ||
        row.pid + '.json' !== entry.name
      )
        continue
      try {
        process.kill(row.pid, 0)
        if (!own) return true
        own = false
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ESRCH') return true
      }
    } catch {
      // Other registry entries may be removed during enumeration.
    } finally {
      await handle.close()
    }
  }
  return false
}

type Tape = {
  inode: string
  offset: number
  mtime: number
  count: number
  identified: boolean
  earlier: boolean
  lines: Line[]
  chars: number
}
function fresh(inode: string): Tape {
  return { inode, offset: 0, mtime: 0, count: 0, identified: false, earlier: false, lines: [], chars: 0 }
}
function readMessage(tape: Tape, raw: string, source: NativeSource) {
  let row: unknown
  try {
    row = JSON.parse(raw)
  } catch {
    throw Error('Incomplete native history')
  }
  if (!object(row)) return
  let message: Record<string, unknown>
  if (source.kernel === 'claude') {
    if (row.type !== 'assistant' && row.type !== 'user') return
    if (
      row.isSidechain ||
      row.sessionId !== source.id ||
      typeof row.cwd !== 'string' ||
      resolve(row.cwd) !== resolve(source.cwd)
    )
      throw Error('Foreign Claude history')
    tape.identified = true
    if (
      row.isMeta ||
      row.isApiErrorMessage ||
      row.toolUseResult ||
      row.isCompactSummary ||
      row.isVisibleInTranscriptOnly ||
      !object(row.message) ||
      row.message.role !== row.type
    )
      return
    message = row.message
  } else {
    if (!object(row.payload)) return
    const payload = row.payload
    if (row.type === 'session_meta') {
      if (
        payload.id !== source.id ||
        typeof payload.cwd !== 'string' ||
        resolve(payload.cwd) !== resolve(source.cwd) ||
        payload.parent_thread_id ||
        (object(payload.source) && payload.source.subagent)
      )
        throw Error('Foreign Codex history')
      tape.identified = true
      return
    }
    if (!tape.identified) return
    if (row.type === 'event_msg' && payload.type === 'thread_rolled_back') {
      const count = payload.num_turns
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) return
      let n = 0
      while (n < count && tape.lines.length) {
        const removed = tape.lines.pop()!
        tape.chars -= removed.text.length
        if (removed.role === 'user') n++
      }
      return
    }
    if (
      row.type !== 'response_item' ||
      payload.type !== 'message' ||
      (payload.phase && payload.phase !== 'final_answer')
    )
      return
    message = payload
  }
  const { role, content } = message
  if (role !== 'user' && role !== 'assistant') return
  const kind = source.kernel === 'claude' ? 'text' : role === 'user' ? 'input_text' : 'output_text'
  const body =
    typeof content === 'string'
      ? visibleText(content)
      : Array.isArray(content)
        ? content
            .flatMap((block) =>
              object(block) &&
              block.type === kind &&
              typeof block.text === 'string' &&
              !block.synthetic &&
              !block.ignored
                ? [visibleText(block.text)]
                : [],
            )
            .filter(Boolean)
            .join('\n')
        : ''
  if (!body) return
  const time = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN
  const text = body.length > 6000 ? body.slice(0, 5999) + '…' : body
  tape.lines.push({ role, time: Number.isFinite(time) ? time : 0, text, seq: ++tape.count })
  tape.chars += text.length
  while (tape.lines.length > 120 || tape.chars > 64000) {
    tape.chars -= tape.lines.shift()!.text.length
    tape.earlier = true
  }
}

// Parse complete JSONL rows once, retaining only visible text in a bounded
// host-side window. An unfinished last row is retried on the next poll.
// There is deliberately no DSH agent prompt, model call or log append here.
export class NativeFeed {
  private cache = new Map<string, Tape>()
  constructor(private home = homedir()) {}
  async read(source: NativeSource) {
    const path = await transcriptPath(source, this.home)
    if (!path) return
    const stat = await regular(path)
    if (!stat?.size || stat.size > maxBytes) return
    const inode = [stat.dev, stat.ino, stat.birthtimeMs].join(':')
    const key = JSON.stringify([path, source.cwd, source.id])
    const old = this.cache.get(key)
    const tape =
      old &&
      old.inode === inode &&
      old.offset <= stat.size &&
      (old.offset < stat.size || old.mtime === stat.mtimeMs)
        ? { ...old, lines: old.lines.slice() }
        : fresh(inode)
    if (tape.offset !== stat.size) {
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const actual = await handle.stat()
        if (actual.dev !== stat.dev || actual.ino !== stat.ino || actual.size < stat.size) return
        const stream = handle.createReadStream({ start: tape.offset, end: stat.size - 1, autoClose: false })
        let fragments: Buffer[] = []
        let length = 0
        for await (const chunk of stream) {
          let start = 0
          while (start < chunk.length) {
            const at = chunk.indexOf(10, start)
            const part = chunk.subarray(start, at < 0 ? chunk.length : at)
            length += part.length
            if (length <= lineLimit) fragments.push(part)
            if (at < 0) break
            if (length > lineLimit) tape.earlier = true
            else if (length) readMessage(tape, Buffer.concat(fragments).toString('utf8'), source)
            tape.offset += length + 1
            length = 0
            fragments = []
            start = at + 1
          }
        }
      } finally {
        await handle.close()
      }
    }
    if (!tape.identified) return
    tape.mtime = stat.mtimeMs
    this.cache.delete(key)
    if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, tape)
    return { lines: tape.lines, earlier: tape.earlier }
  }
}
