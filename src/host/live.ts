import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { liveRequest, pending, type LiveResponse, type Delivery, type LiveTarget } from '../shared/live.ts'
import type { LiveAdapter, LivePeer, LiveResult } from './live-adapter.ts'

type Source = { cwd?: string }
type Ticket = { sid: string; adapter: LiveAdapter; peer: LivePeer; target: LiveTarget; expires: number }
type Job = { sid: string; expires: number; receipt: Delivery }
const error = (note: string): LiveResponse => ({ kind: 'error', note })
const expired = '收件人已变化、离线或选择已过期，未发送。请通过 @ 重新选择。'
const unknown = '未能确认回复，请先查看原会话。为避免重复操作，未自动重发。'
const clean = (s: string) => s.replace(/[\p{C}\s]+/gu, ' ').trim()
const ttl = 15 * 60 * 1000
const filter = (text: string) => {
  const words = text.toLowerCase().trim().split(/\s+/)
  return (p: LivePeer, a: LiveAdapter) => {
    const value = [
      a.engine === 'claude' ? 'claude code' : 'codex',
      p.name,
      p.id,
      basename(p.cwd),
      '本机 活跃会话',
    ]
      .join(' ')
      .toLowerCase()
    return words.every((word) => {
      if (word === 'cc' || word === 'claude' || word === 'claudecode') return a.engine === 'claude'
      if (word === 'codex') return a.engine === 'codex'
      return value.includes(word)
    })
  }
}

// Exclude all existing Bridge bindings, including archived ones. Do not
// deserialize journal payloads, enumerate transcripts, or start an ACP worker.
export async function boundNativeIds(root: string): Promise<Set<string>> {
  const path = join(root, 'sidecar.sqlite')
  const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!stat) return new Set()
  if (!stat.isFile() || stat.nlink !== 1) throw Error('Invalid sidecar')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false })
  try {
    return new Set(
      db
        .prepare('SELECT acp_session_id FROM bindings')
        .all()
        .map((row) => String(row.acp_session_id)),
    )
  } finally {
    db.close()
  }
}

function label(adapter: LiveAdapter, peer: LivePeer): LiveTarget {
  const folder = clean(basename(peer.cwd)).slice(0, 48)
  return {
    engine: adapter.engine,
    pin: randomUUID(),
    name: clean(peer.name).slice(0, 68) || folder || (adapter.engine === 'claude' ? 'Claude Code' : 'Codex'),
    folder,
    badge: clean(peer.id).slice(-8),
    status: peer.status,
  }
}

export class LiveMailbox {
  private tickets = new Map<string, Ticket>()
  private jobs = new Map<string, Job>()
  private reservations = new Set<string>()
  private cache = new Map<LiveAdapter, { until: number; list: Promise<LivePeer[]> }>()
  constructor(
    private adapters: LiveAdapter[],
    private source: (sid: string) => Source | undefined,
    private bound: () => Promise<Set<string>>,
    private stop: AbortSignal,
  ) {
    const timer = setInterval(() => this.prune(), 60_000)
    timer.unref()
    stop.addEventListener(
      'abort',
      () => {
        clearInterval(timer)
        this.jobs.clear()
        this.tickets.clear()
        this.cache.clear()
      },
      { once: true },
    )
  }

  private prune() {
    const now = Date.now()
    for (const [k, v] of this.tickets) if (v.expires <= now) this.tickets.delete(k)
    for (const [k, v] of this.jobs) if (v.expires <= now) this.jobs.delete(k)
    for (const [k, v] of this.cache) if (v.until <= now) this.cache.delete(k)
  }

  private discover(a: LiveAdapter, fresh = false) {
    const old = this.cache.get(a)
    if (!fresh && old && old.until > Date.now()) return old.list
    const signal = AbortSignal.any([this.stop, AbortSignal.timeout(3500)])
    const list = a.discover(signal).catch(() => [])
    if (!fresh) this.cache.set(a, { list, until: Date.now() + 2500 })
    return list
  }

  private receipts(sid: string): LiveResponse {
    const rows = [...this.jobs.values()].filter((j) => j.sid === sid).reverse()
    return {
      kind: 'deliveries',
      rows: rows.filter((j, i) => i < 8 || pending(j.receipt)).map((j) => ({ ...j.receipt })),
    }
  }

  async run(input: unknown): Promise<LiveResponse> {
    const req = liveRequest.safeParse(input)
    if (!req.success || this.stop.aborted) return error('本机会话请求无效。')
    const q = req.data
    const from = this.source(q.sid)
    if (!from) return error('请在可用的 DSH 主会话中发送。')
    this.prune()
    if (q.action === 'read') return this.receipts(q.sid)
    if (q.action === 'dismiss') {
      const existing = this.jobs.get(q.pin)
      if (existing?.sid === q.sid && !pending(existing.receipt)) this.jobs.delete(q.pin)
      return this.receipts(q.sid)
    }
    if (q.action === 'find') {
      const [lists, bound] = await Promise.all([
        Promise.all(this.adapters.map(async (adapter) => ({ adapter, peers: await this.discover(adapter) }))),
        this.bound().catch(() => undefined),
      ])
      if (!bound || this.stop.aborted) return { kind: 'choices', rows: [] }
      const matches = filter(q.query)
      const entries = lists.flatMap(({ adapter, peers }) =>
        peers
          .filter((peer) => !bound.has(peer.id) && matches(peer, adapter))
          .map((peer) => ({ adapter, peer })),
      )
      entries.sort((a, b) => Number(b.peer.cwd === from.cwd) - Number(a.peer.cwd === from.cwd))
      const rows = entries.slice(0, 18).map(({ adapter, peer }) => {
        const target = label(adapter, peer)
        this.tickets.set(target.pin, { sid: q.sid, adapter, peer, target, expires: Date.now() + ttl })
        return target
      })
      while (this.tickets.size > 4096) this.tickets.delete(this.tickets.keys().next().value!)
      return { kind: 'choices', rows }
    }
    // The opaque, host-issued address is scoped to one composer, one process
    // incarnation and one submission. Never resolve a stale chip by name.
    const seen = this.jobs.get(q.pin)
    if (seen)
      return seen.sid === q.sid && seen.receipt.question === q.text ? this.receipts(q.sid) : error(expired)
    const t = this.tickets.get(q.pin)
    if (!t || t.sid !== q.sid) return error(expired)
    if (!q.text.trim() || /\x00|\[\[sat-delegate:|dsh-session:/.test(q.text))
      return error('只支持纯文本，不能混入引用或委派。')
    const route = JSON.stringify([t.adapter.engine, t.peer.id])
    if (this.reservations.has(route)) return error('正在等待该会话回复，请稍后再发。')
    if (this.reservations.size >= 6 || this.jobs.size + this.reservations.size >= 128)
      return error('等待中的消息或回执过多，请稍后重试或关闭已读回执。')
    this.reservations.add(route)
    try {
      const peers = await this.discover(t.adapter, true)
      const candidates = peers.filter((p) => p.id === t.peer.id)
      const p = candidates[0]
      const ids = await this.bound().catch(() => undefined)
      if (
        !p ||
        p.instance !== t.peer.instance ||
        p.cwd !== t.peer.cwd ||
        candidates.length !== 1 ||
        !ids ||
        ids.has(p.id) ||
        t.expires <= Date.now() ||
        this.stop.aborted ||
        !this.source(t.sid)
      ) {
        this.cache.delete(t.adapter)
        this.tickets.delete(q.pin)
        return error(expired)
      }
      this.tickets.delete(q.pin)
      const receipt: Delivery = { target: t.target, question: q.text, phase: 'sending', text: '' }
      this.jobs.set(q.pin, { sid: t.sid, receipt, expires: Date.now() + ttl })
      void this.deliver(t.adapter, p, receipt).finally(() => this.reservations.delete(route))
      return this.receipts(t.sid)
    } finally {
      if (!this.jobs.has(q.pin)) this.reservations.delete(route)
    }
  }

  private async deliver(adapter: LiveAdapter, peer: LivePeer, receipt: Delivery) {
    const signal = AbortSignal.any([this.stop, AbortSignal.timeout(150_000)])
    let result: LiveResult
    try {
      result = await adapter.send(peer, receipt.question, signal, (phase) => {
        if (!signal.aborted && pending(receipt)) receipt.phase = phase
      })
    } catch {
      result = { phase: 'unknown', text: unknown }
    }
    receipt.phase = result.phase
    receipt.text =
      result.text.length > 16000 ? result.text.slice(0, 16000) + '…（完整回复请查看原会话）' : result.text
  }
}
