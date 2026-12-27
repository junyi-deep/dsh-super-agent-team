import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, lstat, mkdtemp, open, readFile, realpath, rmdir } from 'node:fs/promises'
import { createConnection, createServer, type Socket } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { LiveAdapter, LivePeer, LiveProgress, LiveResult } from './live-adapter.ts'
import { findCli } from './local-agents.ts'

const run = promisify(execFile)
const supported = process.platform === 'darwin' || process.platform === 'linux'
const owner = process.getuid?.()
const listed = z.object({
  sessionId: z.uuid(),
  pid: z.int().positive(),
  cwd: z.string().refine(isAbsolute),
  kind: z.enum(['interactive', 'background']),
  name: z.string().optional(),
  status: z.enum(['idle', 'busy', 'waiting']),
})
const registered = listed.pick({ sessionId: true, pid: true, cwd: true }).extend({
  startedAt: z.int().positive(),
  procStart: z.union([z.string(), z.number()]),
  peerProtocol: z.literal(1),
  messagingSocketPath: z.string().refine(isAbsolute),
})

const rejected: LiveResult = {
  phase: 'rejected',
  text: 'Claude Code 原会话或收件地址已不可用，未发送。请重新选择。',
}
const unknown: LiveResult = {
  phase: 'unknown',
  text: '尚未收到 Claude Code 的有效回复。请在原会话核对消息和审批状态，避免重复发送。',
}

// macOS exposes /private/tmp and /private/var through fixed system aliases.
// Refuse symlinks in the remainder of either path, including the socket itself.
async function ownedDirectory(path: string, mask = 0o077) {
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.uid !== owner || stat.mode & mask) return false
  const canonical = await realpath(path)
  return (
    canonical === path ||
    (process.platform === 'darwin' && /^\/(tmp|var)\//.test(path) && canonical === '/private' + path)
  )
}

async function configRoot() {
  const root = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  if (!supported || owner === undefined || !isAbsolute(root) || !(await ownedDirectory(root, 0o022))) return
  if (await ownedDirectory(join(root, 'sessions'))) return root
}

async function processStart(pid: number, signal: AbortSignal) {
  if (process.platform === 'linux') {
    const stat = await readFile('/proc/' + pid + '/stat', { encoding: 'utf8', signal })
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  }
  const { stdout } = await run('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    env: { TZ: 'UTC', LC_ALL: 'C' },
    timeout: 1500,
    signal,
  })
  return stdout.trim().replace(/\s+/g, ' ')
}

// agents --json is the source of live candidates. The v1 registry supplies only
// the missing local address and the process incarnation. Never read a .key file,
// a transcript or a process environment. Never resume a session on discovery.
async function endpoint(root: string, pid: number, signal: AbortSignal) {
  const file = await open(
    join(root, 'sessions', pid + '.json'),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const stat = await file.stat()
    if (
      !stat.isFile() ||
      stat.uid !== owner ||
      stat.nlink !== 1 ||
      stat.mode & 0o022 ||
      stat.size > 64 * 1024
    )
      return
    const row = registered.parse(JSON.parse(await file.readFile({ encoding: 'utf8', signal })))
    const path = row.messagingSocketPath
    const dir = dirname(path)
    if (row.pid !== pid || path !== resolve(path) || basename(path) !== pid + '.sock') return
    const roots = [process.env.XDG_RUNTIME_DIR, process.env.CLAUDE_CODE_TMPDIR, tmpdir(), '/tmp']
    if (
      dir !== '/tmp/cc-socks-' + owner &&
      !roots.some((base) => base && isAbsolute(base) && join(base, 'cc-socks') === dir)
    )
      return
    if (!(await ownedDirectory(dir))) return
    const socket = await lstat(path)
    if (!socket.isSocket() || socket.uid !== owner || socket.mode & 0o077 || socket.nlink !== 1) return
    if (String(row.procStart).trim().replace(/\s+/g, ' ') !== (await processStart(pid, signal))) return
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          row.sessionId,
          row.startedAt,
          row.procStart,
          path,
          socket.dev,
          socket.ino,
          socket.birthtimeMs,
        ]),
      )
      .digest('hex')
    return { id: row.sessionId, cwd: row.cwd, instance: pid + ':' + fingerprint, path }
  } finally {
    await file.close()
  }
}

async function discover(signal: AbortSignal): Promise<LivePeer[]> {
  const root = await configRoot().catch(() => undefined)
  if (!root || signal.aborted) return []
  const PATH = [process.env.PATH, join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin']
    .filter(Boolean)
    .join(':')
  const executable = await findCli({ cli: 'claude', variable: 'CLAUDE_CODE_EXECUTABLE' }, { PATH })
  if (!executable) return []
  let list: unknown
  try {
    const { stdout } = await run(executable, ['agents', '--json'], {
      cwd: root,
      env: { ...process.env, PATH },
      signal,
      timeout: 3500,
      maxBuffer: 1024 * 1024,
    })
    list = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const peers: LivePeer[] = []
  for (const item of list.slice(0, 256)) {
    if (signal.aborted) break
    const parsed = listed.safeParse(item)
    if (!parsed.success) continue
    const { sessionId, pid, name, status, cwd } = parsed.data
    const current = await endpoint(root, pid, signal).catch(() => undefined)
    if (!current || current.id !== sessionId || current.cwd !== cwd) continue
    peers.push({
      id: sessionId,
      cwd,
      instance: current.instance,
      name: name?.trim() || basename(cwd) || 'Claude Code',
      status,
    })
  }
  return peers
}

type Progress = (phase: LiveProgress) => void
type Address = NonNullable<Awaited<ReturnType<typeof endpoint>>>

async function currentAddress(peer: LivePeer, signal: AbortSignal) {
  const root = await configRoot().catch(() => undefined)
  const pid = Number(peer.instance.split(':')[0])
  if (!root || !Number.isSafeInteger(pid) || pid < 1 || signal.aborted) return
  const current = await endpoint(root, pid, signal).catch(() => undefined)
  if (current?.instance === peer.instance && current.id === peer.id && current.cwd === peer.cwd)
    return current
}

// Each send gets a different reply address. A receipt confirms at most a
// delivery state, never a model response. A reply must also identify the
// selected inbox in both its outer frame and Claude's native peer envelope.
function parseReply(line: string, from: string, id: string, progress: Progress): LiveResult | undefined {
  const frame = JSON.parse(line)
  if (frame?.from !== from) return
  if (frame.type === 'control' && frame.action === 'peer_message_status' && frame.orig_msg_id === id) {
    if (frame.status === 'held') progress('waiting')
    if (frame.status === 'delivered') progress('sent')
    if (frame.status === 'denied') return { phase: 'rejected', text: 'Claude Code 原会话拒绝接收这条消息。' }
    if (frame.status === 'expired')
      return { phase: 'unknown', text: '原会话的消息审批已过期。请在 Claude Code 中核对。' }
    return
  }
  const content = frame.message?.content
  if (
    frame.msgV !== 1 ||
    frame.type !== 'user' ||
    frame.message?.role !== 'user' ||
    typeof content !== 'string'
  )
    return
  const envelope =
    /^<cross-session-message from="([^"]+)"[^>\r\n]*>\n([\s\S]+)\n<\/cross-session-message>$/.exec(content)
  const text = envelope?.[2]?.trim()
  if (envelope?.[1] === from && text) return { phase: 'reply', text }
}

function exchange(
  peer: LivePeer,
  destination: Address,
  reply: string,
  text: string,
  signal: AbortSignal,
  progress: Progress,
): Promise<LiveResult> {
  return new Promise((resolve) => {
    const id = randomUUID()
    const from = 'uds:' + reply
    const target = 'uds:' + encodeURIComponent(destination.path).replaceAll('%2F', '/')
    const connections = new Set<Socket>()
    let sent = false
    let done = false
    const server = createServer((socket) => {
      connections.add(socket)
      socket.on('error', () => socket.destroy())
      socket.on('close', () => connections.delete(socket))
      socket.setTimeout(3000, () => socket.destroy())
      socket.setEncoding('utf8')
      let line = ''
      socket.on('data', (chunk) => {
        line += chunk
        if (done || !sent || line.length > 128 * 1024) return socket.destroy()
        const newline = line.indexOf('\n')
        if (newline < 0) return
        socket.destroy()
        try {
          const result = parseReply(line.slice(0, newline), target, id, progress)
          if (result) finish(result)
        } catch {
          // Malformed or unrelated data is not evidence of delivery.
        }
      })
    })
    server.maxConnections = 8
    const fail = () => finish(sent ? unknown : rejected)
    function finish(result: LiveResult) {
      if (done) return
      done = true
      signal.removeEventListener('abort', fail)
      for (const socket of connections) socket.destroy()
      server.close(() => resolve(result))
    }
    server.on('error', fail)
    server.listen(reply, async () => {
      try {
        await chmod(reply, 0o600)
        if (done || signal.aborted) return fail()
        const message = [
          '<cross-session-message from="' + from + '" from-name="DSH">',
          text,
          '请只用 SendMessage 向上方 from 地址回复一次，直接返回结果。',
          '</cross-session-message>',
        ].join('\n')
        const frame = {
          msgV: 1,
          type: 'user',
          msg_id: id,
          from,
          session_id: peer.id,
          priority: 'next',
          message: { role: 'user', content: message },
        }
        const client = createConnection(destination.path, async () => {
          // A /clear, an exit or a replaced socket after the menu opened must
          // not retarget this prompt. The receiver also checks session_id.
          const current = await currentAddress(peer, signal)
          if (done || signal.aborted || client.destroyed || !current) return fail()
          sent = true
          client.end(JSON.stringify(frame) + '\n')
          // A socket write does not prove that the native session queued it.
          progress('sent')
        })
        connections.add(client)
        client.on('close', () => connections.delete(client))
        client.on('error', fail)
      } catch {
        fail()
      }
    })
    signal.addEventListener('abort', fail, { once: true })
  })
}

async function send(
  peer: LivePeer,
  text: string,
  signal: AbortSignal,
  progress: Progress,
): Promise<LiveResult> {
  if (signal.aborted || !text.trim() || /<\/?cross-session-message\b/i.test(text)) {
    return { phase: 'rejected', text: '消息为空、已取消或包含保留的会话标记，未发送。' }
  }
  const destination = await currentAddress(peer, signal)
  if (!destination || signal.aborted) return rejected
  const dir = await mkdtemp('/tmp/dsh-cc-').catch(() => undefined)
  if (!dir) return rejected
  try {
    if (!(await ownedDirectory(dir)) || signal.aborted) return rejected
    const address = join(dir, randomBytes(16).toString('hex') + '.sock')
    const result = await exchange(peer, destination, address, text, signal, progress)
    if (result.phase === 'reply' && !(await currentAddress(peer, signal))) return unknown
    return result
  } finally {
    await rmdir(dir).catch(() => {})
  }
}

export function claudeLive(): LiveAdapter {
  return { engine: 'claude', discover, send }
}
