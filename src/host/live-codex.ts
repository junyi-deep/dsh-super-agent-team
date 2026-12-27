import { createHash, randomUUID } from 'node:crypto'
import { lstat, readlink, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Agent, WebSocket } from 'undici'
import { z } from 'zod'
import type { LiveAdapter, LivePeer, LiveResult } from './live-adapter.ts'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const unavailable = () => Error('Codex 本机服务不可用')

// Only the CLI's fixed control socket. No TCP fallback, environment-supplied
// server URL, process launch, or daemon bootstrap. Never follow arbitrary links.
async function endpoint() {
  const uid = process.getuid?.()
  const home = process.env.CODEX_HOME || join(homedir(), '.codex')
  if (uid === undefined || !isAbsolute(home)) throw unavailable()
  async function directory(path: string, unsafe: number) {
    const dir = await lstat(path)
    if (!dir.isDirectory() || dir.uid !== uid || dir.mode & unsafe) throw unavailable()
  }
  await directory(home, 0o022)
  const canonical = await realpath(home)
  if (
    canonical !== home &&
    !(process.platform === 'darwin' && /^\/(tmp|var)\//.test(home) && canonical === '/private' + home)
  )
    throw unavailable()
  const dir = join(canonical, 'app-server-control')
  await directory(dir, 0o077)
  let path = join(dir, 'app-server-control.sock')
  const link = await lstat(path)
  if (link.isSymbolicLink()) {
    // On macOS Codex shortens Unix socket paths with a deterministic link.
    // Resolve the exact expected destination ourselves, then connect directly.
    const parent = join(await realpath('/tmp'), 'codex-daemon-' + uid)
    const target = join(parent, hash(path))
    if (link.uid !== uid || (await readlink(path)) !== target) throw unavailable()
    await directory(parent, 0o077)
    path = target
  }
  const socket = await lstat(path, { bigint: true })
  if (!socket.isSocket() || socket.uid !== BigInt(uid) || socket.nlink !== 1n || socket.mode & 0o077n)
    throw unavailable()
  return {
    path,
    identity: hash([path, socket.dev, socket.ino, socket.ctimeNs].join(':')),
  }
}

type Rpc = (method: string, params?: object) => Promise<unknown>
class Unsupported extends Error {}
class NoTurns extends Error {
  constructor(readonly threadId: string) {
    super()
  }
}

function rpcError(error: { code?: number; message?: unknown }) {
  if (error.code === -32601) return new Unsupported()
  if (error.code === -32600 && typeof error.message === 'string') {
    const match =
      /^thread ([0-9a-f-]{36}) is not materialized yet; thread\/turns\/list is unavailable before first user message$/.exec(
        error.message,
      )
    if (match) return new NoTurns(match[1]!)
  }
  return unavailable()
}

// One local WebSocket per discovery/send. Unsolicited notifications and server
// requests (in particular approvals) belong to the original client.
async function connected<T>(signal: AbortSignal, run: (rpc: Rpc, identity: string) => Promise<T>) {
  signal.throwIfAborted()
  const { path, identity } = await endpoint()
  signal.throwIfAborted()
  const dispatcher = new Agent({
    socketPath: path,
    connectTimeout: 1500,
    headersTimeout: 2000,
    webSocket: { maxPayloadSize: 4 * 1024 * 1024 },
  })
  const ws = new WebSocket('ws://localhost/', { dispatcher })
  const ready = Promise.withResolvers<void>()
  const pending = new Map<number, PromiseWithResolvers<unknown>>()
  const fail = () => {
    ready.reject(unavailable())
    for (const task of pending.values()) task.reject(unavailable())
  }
  const timeout = setTimeout(fail, 3000)
  signal.addEventListener('abort', fail, { once: true })
  ws.onopen = () => ready.resolve()
  ws.onerror = ws.onclose = fail
  ws.onmessage = ({ data }) => {
    try {
      const packet = JSON.parse(data)
      if (!packet || packet.method) return
      const task = pending.get(packet.id)
      if (packet.error) task?.reject(rpcError(packet.error))
      else task?.resolve(packet.result)
    } catch {
      fail()
    }
  }
  let seq = 0
  const rpc: Rpc = async (method, params = {}) => {
    signal.throwIfAborted()
    if (ws.readyState !== ws.OPEN) throw unavailable()
    const id = ++seq
    const task = Promise.withResolvers<unknown>()
    pending.set(id, task)
    const timer = setTimeout(() => task.reject(unavailable()), 5000)
    try {
      ws.send(JSON.stringify({ method, id, params }))
      return await task.promise
    } finally {
      clearTimeout(timer)
      pending.delete(id)
    }
  }
  try {
    await ready.promise
    clearTimeout(timeout)
    if ((await endpoint()).identity !== identity) throw unavailable()
    await rpc('initialize', {
      clientInfo: { name: 'dsh_agent_bridge', version: '1.0' },
      capabilities: { experimentalApi: true },
    })
    ws.send(JSON.stringify({ method: 'initialized', params: {} }))
    return await run(rpc, identity)
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', fail)
    ws.close()
    await dispatcher.destroy()
  }
}

const ids = z.object({
  data: z.array(z.uuid()),
  nextCursor: z.string().nullish(),
})
async function loaded(rpc: Rpc) {
  const threads = new Set<string>()
  let cursor: string | null | undefined
  for (let page = 0; page < 4; page++) {
    const list = ids.parse(await rpc('thread/loaded/list', { cursor, limit: 64 }))
    for (const id of list.data) threads.add(id)
    if (!list.nextCursor || list.nextCursor === cursor) break
    cursor = list.nextCursor
  }
  return threads
}

const meta = z.object({
  thread: z.object({
    id: z.uuid(),
    cwd: z.string(),
    createdAt: z.number(),
    updatedAt: z.number().optional(),
    sessionId: z.string().nullish(),
    path: z.string().nullish(),
    preview: z.string().nullish(),
    name: z.string().nullish(),
    parentThreadId: z.null().optional(),
    attachedToThreadId: z.null().optional(),
    source: z.enum(['cli', 'vscode', 'appServer']),
    ephemeral: z.literal(false),
    canAcceptDirectInput: z.literal(true),
    status: z.object({
      type: z.enum(['active', 'idle']),
      activeFlags: z.array(z.string()).optional(),
    }),
  }),
})
async function readPeer(rpc: Rpc, identity: string, id: string): Promise<LivePeer | undefined> {
  const parsed = meta.safeParse(await rpc('thread/read', { threadId: id, includeTurns: false }))
  if (!parsed.success) return
  const t = parsed.data.thread
  if (t.id !== id || !isAbsolute(t.cwd)) return
  // Before the first user message the daemon synthesizes both timestamps on
  // each read. Bind this short-lived identity to the session's allocated path
  // instead. Never open the rollout. A first turn elsewhere invalidates the pin.
  const fresh =
    t.status.type === 'idle' &&
    t.preview === '' &&
    t.createdAt === t.updatedAt &&
    t.sessionId === id &&
    t.path &&
    isAbsolute(t.path) &&
    basename(t.path).endsWith('-' + id + '.jsonl')
  const instance = fresh
    ? 'fresh:' + hash([identity, id, t.path, t.cwd, t.source].join(':'))
    : hash([identity, id, t.createdAt].join(':'))
  const waiting = t.status.activeFlags?.some(
    (flag) => flag === 'waitingOnApproval' || flag === 'waitingOnUserInput',
  )
  return {
    id,
    cwd: t.cwd,
    instance,
    name: t.name?.trim().slice(0, 120) || 'Codex',
    status: t.status.type === 'idle' ? 'idle' : waiting ? 'waiting' : 'busy',
  }
}

const item = z.object({
  type: z.string(),
  clientId: z.string().nullish(),
  content: z.unknown().optional(),
  text: z.string().nullish(),
  phase: z.string().nullish(),
  delivery: z.string().nullish(),
})
const turns = z.object({
  data: z.array(z.object({ id: z.string(), status: z.string(), items: z.array(item) })),
})
const accepted = z.object({
  queuedSubmission: z.object({
    id: z.string().min(1),
    clientUserMessageId: z.string(),
  }),
})
const unknown: LiveResult = {
  phase: 'unknown',
  text: '未能确认 Codex 的最终回复。请在原会话核对，避免重复发送。',
}
const rejected: LiveResult = {
  phase: 'rejected',
  text: 'Codex 原会话已不可用，消息未发出。请重新选择活跃会话。',
}

// Read only turn headers to establish a boundary before submitting. The queue
// returns a submission ID, not a turn ID. Match the random client ID persisted
// on our own userMessage, never the newest text or the first completed turn.
async function headers(rpc: Rpc, threadId: string, limit: number, fresh: boolean) {
  try {
    return turns.parse(await rpc('thread/turns/list', { threadId, itemsView: 'notLoaded', limit })).data
  } catch (err) {
    if (fresh && err instanceof NoTurns && err.threadId === threadId) return []
    throw err
  }
}
async function reply(
  rpc: Rpc,
  threadId: string,
  anchor: string | undefined,
  clientId: string,
  question: string,
  fresh: boolean,
): Promise<LiveResult | undefined> {
  const list = await headers(rpc, threadId, 16, fresh)
  const count = anchor ? list.findIndex((t) => t.id === anchor) : list.length
  if (count < 0) return unknown
  const completed = new Set(
    list
      .slice(0, count)
      .filter((t) => t.status !== 'inProgress')
      .map((t) => t.id),
  )
  if (!completed.size) return
  const page = turns.parse(
    await rpc('thread/turns/list', {
      threadId,
      itemsView: 'summary',
      deferImages: true,
      limit: count,
    }),
  )
  const matches = page.data.filter(
    (t) => completed.has(t.id) && t.items.some((i) => i.type === 'userMessage' && i.clientId === clientId),
  )
  const turn = matches[0]
  if (!turn) return
  const users = turn.items.filter((i) => i.type === 'userMessage')
  const content = users[0]?.content
  // Reject a queue edit or a second user's steering message in the same turn.
  if (
    matches.length !== 1 ||
    turn.status !== 'completed' ||
    users.length !== 1 ||
    !Array.isArray(content) ||
    content.length !== 1 ||
    content[0]?.type !== 'text' ||
    content[0].text !== question
  )
    return unknown
  const answer = turn.items
    .slice(turn.items.indexOf(users[0]!) + 1)
    .findLast((i) => i.type === 'agentMessage' && !i.delivery && (!i.phase || i.phase === 'final_answer'))
  return answer?.text?.trim() ? { phase: 'reply', text: answer.text } : unknown
}

export function codexLive(): LiveAdapter {
  return {
    engine: 'codex',
    async discover(signal) {
      return connected(signal, async (rpc, identity) => {
        const ids = [...(await loaded(rpc))]
        const rows: LivePeer[] = []
        for (let i = 0; i < ids.length; i += 12) {
          signal.throwIfAborted()
          const batch = await Promise.all(
            ids.slice(i, i + 12).map((id) => readPeer(rpc, identity, id).catch(() => undefined)),
          )
          for (const row of batch) if (row) rows.push(row)
        }
        return rows
      }).catch(() => [])
    },
    async send(peer, text, signal, progress) {
      let submitted = false
      try {
        return await connected<LiveResult>(signal, async (rpc, identity) => {
          const threadId = peer.id
          if (!(await loaded(rpc)).has(threadId)) return rejected
          const fresh = peer.instance.startsWith('fresh:')
          const anchor = (await headers(rpc, threadId, 1, fresh))[0]?.id
          if (fresh && anchor !== undefined) return rejected
          const current = await readPeer(rpc, identity, threadId)
          if (!current || current.instance !== peer.instance || current.cwd !== peer.cwd) return rejected
          const clientUserMessageId = randomUUID()
          signal.throwIfAborted()
          submitted = true
          // Unlike turn/start, queue/add cannot steer a concurrent turn. Never
          // invoke thread/resume, change the target's settings or replay a send.
          const ack = accepted.parse(
            await rpc('thread/queue/add', {
              threadId,
              clientUserMessageId,
              input: [{ type: 'text', text, text_elements: [] }],
            }).catch((err) => {
              if (err instanceof Unsupported) submitted = false
              throw err
            }),
          )
          if (ack.queuedSubmission.clientUserMessageId !== clientUserMessageId) return unknown
          progress(current.status === 'idle' ? 'sent' : current.status === 'waiting' ? 'waiting' : 'queued')
          for (let i = 0; ; i++) {
            await delay(Math.min(250 + i * 200, 1500), undefined, { signal })
            const result = await reply(rpc, threadId, anchor, clientUserMessageId, text, fresh)
            if (result) return result
          }
        })
      } catch (err) {
        if (submitted) return unknown
        if (err instanceof Unsupported)
          return {
            phase: 'rejected',
            text: '此版本 Codex 不支持原会话消息队列，消息未发出。',
          }
        return rejected
      }
    },
  }
}
