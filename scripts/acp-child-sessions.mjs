// Copied into the bundled ACP host. Only a validated v1 subagent_update grants
// ownership. A tool name, a message reference or a replay grants no authority.
import { createHash } from 'node:crypto'
import { redactSecretText } from '../../domain/observability/redaction.js'

const anchor = 'agent-bridge:children'
const maximum = 64
const active = new Set(['running', 'waiting', 'cancelling'])
const terminal = new Set(['completed', 'cancelled', 'failed'])
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 36)
const key = (value) => typeof value === 'string' && value.length > 0 && value.length <= 1024
const clean = (value, limit = 4000) => {
  if (typeof value !== 'string') return ''
  const safe = redactSecretText(value)
  return safe.length > limit ? safe.slice(0, limit - 1) + '…' : safe
}
const text = (block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : '')
const currentState = (value) => {
  if (value?.state === 'running') return 'running'
  if (value?.state === 'requires_action') return 'waiting'
  if (value?.state !== 'idle') return 'interrupted'
  if (value.stopReason === 'end_turn') return 'completed'
  if (value.stopReason === 'cancelled') return 'cancelled'
  if (['error', 'refusal', 'max_tokens', 'max_turn_requests'].includes(value.stopReason)) return 'failed'
  return 'interrupted'
}
function append(row, block) {
  if (row.full) return
  const next = row.text + text(block)
  if (next.length > 32_768) {
    row.text = '［子代理消息超过预览长度］'
    row.full = true
  } else row.text = next
}
function add(child, id, role) {
  if (!child.messages.has(id)) {
    if (child.messages.size >= maximum) child.messages.delete(child.messages.keys().next().value)
    child.messages.set(id, { role, text: '' })
  }
  return child.messages.get(id)
}
// Codex emits the child stream first, then a FINAL_ANSWER delivery on the
// parent after idle. That delivery may have a different id and no linkage.
// Collapse only a matching cross-source pair, never two equal text chunks or
// two independent sends. Keep the original rows for subsequent sparse upserts.
function visibleMessages(row) {
  const result = []
  for (const msg of row.messages.values()) {
    const last = result.at(-1)
    if (
      msg.text &&
      last?.text === msg.text &&
      ((last.stream && msg.handback) || (last.handback && msg.stream))
    ) {
      result[result.length - 1] = { role: 'assistant', text: msg.text }
    } else result.push(msg)
  }
  return result
}
function prune(detail) {
  // Leave room for the sidecar's own redaction/encoding. Prefer the newest
  // complete messages, never write truncated JSON or grant tokens.
  let result = JSON.stringify(detail)
  while (result.length > 13_000 && detail.messages.length) {
    detail.messages.shift()
    result = JSON.stringify(detail)
  }
  return result
}
function childrenOf(profiles, sid) {
  const live = []
  for (const profile of profiles.values()) {
    const runtime = profile.runtimeForSession(sid)
    const children = runtime?.options?.bridgeChildren
    if (!children || children.sid !== sid || !children.connection?.isTransportAvailable) continue
    const session = profile.sessionOf(sid)
    if (!session || profile.runtimeOwners.get(runtime) !== (session.identity ?? session)) continue
    if (
      runtime.connection === children.connection &&
      runtime.acpSessionId === children.root &&
      !runtime.cancelledSessionRefreshPending
    )
      live.push(children)
  }
  return live
}
export function childService(profiles, storage) {
  return {
    async list(sid) {
      const saved = await storage
        ?.activitySnapshot(sid, 200, {
          ownerDshSessionId: sid,
          promptAnchorMessageId: anchor,
        })
        .catch(() => [])
      const rows = new Map()
      for (const activity of saved ?? []) {
        try {
          const row = JSON.parse(activity.rawDetail)
          if (activity.activityId !== 'bridge-child:' + row.id || !Array.isArray(row.messages)) continue
          rows.set(row.id, {
            ...row,
            canCancel: false,
            state: terminal.has(row.state) ? row.state : 'interrupted',
          })
        } catch {
          /* Never trust damaged snapshots for controls. */
        }
      }
      for (const live of childrenOf(profiles, sid)) {
        for (const row of live.list()) {
          const old = rows.get(row.id)
          if (old && live.historical(row.id)) continue
          if (old && !row.task) row.task = old.task
          rows.set(row.id, row)
        }
      }
      return [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, maximum)
    },
    async cancel(sid, id) {
      const owners = childrenOf(profiles, sid).filter((children) =>
        children.list().some((row) => row.id === id && row.canCancel),
      )
      return owners.length === 1 && owners[0].cancel(id)
    },
  }
}

export class ChildSessions {
  rows = new Map()
  packets = new Map()
  constructor(sid, engine, storage) {
    this.sid = sid
    this.engine = engine
    this.storage = storage
  }
  begin(connection, root) {
    if (this.connection === connection && this.root === root) return
    this.close(this.connection)
    this.connection = connection
    this.root = root
    connection.failed?.catch(() => this.close(connection))
  }
  close(connection) {
    if (connection !== this.connection) return
    this.connection = undefined
    this.late = undefined
    for (const row of this.rows.values()) {
      row.lifetime.abort()
      if (active.has(row.state)) row.state = 'interrupted'
      this.save(row)
    }
    this.rows.clear()
    this.packets.clear()
  }
  startPrompt(connection, root, anchor) {
    this.begin(connection, root)
    this.late = undefined
    this.prompt = anchor
    for (const row of this.rows.values()) row.snapshots.clear()
  }
  endPrompt() {
    for (const row of this.rows.values()) {
      row.snapshots.clear()
      this.save(row)
    }
    this.prompt = undefined
  }
  child(sessionId) {
    const row = this.rows.get(sessionId)
    return row && !row.replay && !row.lifetime.signal.aborted ? row : undefined
  }
  requestRoot(sessionId) {
    return this.child(sessionId) && this.connection?.isTransportAvailable ? this.root : undefined
  }
  async requesting(sessionId, check) {
    const row = this.child(sessionId)
    if (!row) return await check()
    const current = row.lifetime
    row.pending++
    try {
      return await check()
    } finally {
      if (row.lifetime === current) row.pending--
    }
  }
  historical(id) {
    return [...this.rows.values()].some((row) => row.id === id && row.replay)
  }
  canCancel(row) {
    return Boolean(
      row.cancel && !row.cancelling && this.child(row.native) && this.connection?.isTransportAvailable,
    )
  }
  async cancel(id) {
    const row = [...this.rows.values()].find((child) => child.id === id)
    if (!row || !this.canCancel(row)) return false
    row.cancelling = true
    try {
      await this.connection.cancel(row.native)
      return true
    } catch {
      // The notification is not an acknowledgement. Never imply success or
      // retry it against a replacement transport.
      row.cancelling = false
      return false
    }
  }
  snapshot(row) {
    const messages = []
    let budget = 16_000
    for (const { role, text, status } of visibleMessages(row).reverse()) {
      if (budget <= 0) break
      const body = clean(text, Math.min(budget, 4000))
      if (!body) continue
      messages.unshift({ role, text: body, ...(status ? { status } : {}) })
      budget -= body.length
    }
    return {
      id: row.id,
      ...(row.parent && { parentId: row.parent.id }),
      ...(row.projected && { sessionId: row.projected }),
      engine: this.engine,
      title: clean(row.title || row.description, 180) || (this.engine === 'claude' ? 'Claude Code' : 'Codex'),
      task: clean(row.task || row.description, 1800),
      state: terminal.has(row.state)
        ? row.state
        : row.cancelling
          ? 'cancelling'
          : row.pending
            ? 'waiting'
            : row.state,
      startedAt: row.startedAt,
      updatedAt: row.updatedAt,
      canCancel: this.canCancel(row),
      messages,
    }
  }
  list() {
    return [...this.rows.values()].map((row) => this.snapshot(row))
  }
  save(row) {
    if (!this.storage || row.replay) return
    const snapshot = this.snapshot(row)
    snapshot.canCancel = false
    const rawDetail = prune(snapshot)
    if (rawDetail === row.saved || rawDetail.length > 13_000) return
    row.saved = rawDetail
    void this.storage
      .upsertActivity({
        dshSessionId: this.sid,
        ownerDshSessionId: this.sid,
        promptAnchorMessageId: anchor,
        activityId: 'bridge-child:' + row.id,
        time: row.updatedAt,
        kind: 'delegated',
        status: terminal.has(row.state) ? row.state : active.has(row.state) ? 'running' : 'unfinished',
        presentation: snapshot.title,
        rawDetail,
      })
      .catch(() => {
        if (row.saved === rawDetail) row.saved = undefined
      })
  }
  announce(owner, update, replay, time) {
    const native = update.sessionId
    const parent = this.rows.get(owner)
    if (!key(native) || native === this.root || native === owner || (owner !== this.root && !parent)) return
    let row = this.rows.get(native)
    if (row && row.parent !== parent) return
    if (!row) {
      if (this.rows.size >= maximum || (parent?.depth ?? 0) >= 16) return
      row = {
        id: hash(this.sid, this.root, native),
        native,
        parent,
        depth: (parent?.depth ?? 0) + 1,
        startedAt: time,
        state: 'interrupted',
        messages: new Map(),
        snapshots: new Map(),
        lifetime: new AbortController(),
        cycle: 0,
        pending: 0,
        replay,
      }
      this.rows.set(native, row)
    }
    // Current state can follow a historical replay. Reasserting an idle
    // snapshot must not create a second DSH child for a historical answer.
    const resuming = row.replay && !replay && active.has(currentState(update.state))
    if (resuming) row.replay = false
    if (update.title !== undefined) row.title = clean(update.title, 180)
    if (update.description !== undefined) row.description = clean(update.description, 1800)
    if (update.capabilities === null) row.cancel = false
    else if (update.capabilities?.cancel !== undefined)
      row.cancel =
        !replay && Boolean(update.capabilities.cancel && typeof update.capabilities.cancel === 'object')
    if (update.state !== undefined) {
      const state = currentState(update.state)
      if (resuming || (active.has(state) && row.lifetime.signal.aborted)) {
        row.cycle++
        row.lifetime = new AbortController()
        row.snapshots.clear()
        row.projected = undefined
        row.completion = undefined
        const history = [...row.messages]
        const request =
          !resuming && history.at(-1)?.[1].role === 'user' && history.at(-1)?.[0] !== row.taskKey
        row.runOffset = history.at(request ? -2 : -1)?.[0]
        row.taskKey = request ? history.at(-1)[0] : undefined
        row.task = request ? history.at(-1)[1].text : undefined
        row.pending = 0
      }
      row.state = replay && active.has(state) ? 'interrupted' : state
      if (terminal.has(row.state)) {
        row.cancelling = false
        row.lifetime.abort()
      }
    }
    row.updatedAt = time
    if (row.state === 'completed' && !row.replay)
      row.completion ??= { time, key: hash(row.id, this.prompt, row.cycle, time) }
    if (update.state !== undefined) this.save(row)
    if (row.completion) this.scheduleLate()
  }
  message(owner, update, time) {
    if (!key(update.messageId)) return
    const id = JSON.stringify([owner, update.messageId])
    if (!this.packets.has(id)) {
      if (this.packets.size >= 256) this.packets.delete(this.packets.keys().next().value)
      this.packets.set(id, { text: '' })
    }
    const packet = this.packets.get(id)
    if (update.sessionUpdate === 'session_message_chunk') append(packet, update.content)
    else {
      for (const field of ['senderSessionId', 'recipientSessionId', 'senderMessageId', 'recipientMessageId'])
        if (update[field] !== undefined) packet[field] = update[field]
      if (update.content !== undefined) {
        packet.text = ''
        packet.full = false
        for (const block of update.content ?? []) append(packet, block)
      }
    }
    const { senderSessionId: sender, recipientSessionId: recipient } = packet
    if (sender !== owner && recipient !== owner) return
    if (sender !== this.root && !this.rows.has(sender)) return
    if (recipient !== this.root && !this.rows.has(recipient)) return
    if (sender === recipient || !packet.text) return
    // Either side may be delivered first. Upserts and mirrored copies share
    // the sender's message identity. Chunks are accumulated per wire copy.
    const canonical = JSON.stringify([
      sender,
      sender === owner ? update.messageId : (packet.senderMessageId ?? update.messageId),
      recipient,
    ])
    for (const [member, role] of [
      [sender, 'assistant'],
      [recipient, 'user'],
    ]) {
      const row = this.rows.get(member)
      if (!row) continue
      if (packet.canonical && packet.canonical !== canonical) {
        row.messages.delete(packet.canonical)
        if (row.taskKey === packet.canonical) row.taskKey = canonical
      }
      const entry = add(row, canonical, role)
      entry.text = packet.text
      entry.handback = member === sender && recipient === (row.parent?.native ?? this.root)
      if (member === recipient && (!row.task || row.taskKey === canonical)) {
        row.taskKey = canonical
        row.task = packet.text
      }
      row.updatedAt = time
      if (row.completion) {
        this.save(row)
        this.scheduleLate()
      }
    }
    packet.canonical = canonical
  }
  accept({ sessionId: owner, update }, replay = false, time = Date.now()) {
    if (!this.connection || (owner !== this.root && !this.rows.has(owner))) return
    const type = update.sessionUpdate
    if (type === 'subagent_update') return this.announce(owner, update, replay, time)
    if (type === 'session_message' || type === 'session_message_chunk')
      return this.message(owner, update, time)
    const row = this.rows.get(owner)
    if (!row) return
    if (type === 'tool_call' || type === 'tool_call_update') {
      if (!key(update.toolCallId)) return
      const tool = add(row, 'tool:' + update.toolCallId, 'tool')
      tool.text = clean(update.title || update.name || tool.text, 256) || '工具调用'
      if (['pending', 'in_progress', 'completed', 'failed', 'cancelled'].includes(update.status))
        tool.status = update.status
    } else if (type === 'agent_message_chunk' || type === 'user_message_chunk') {
      const role = type === 'user_message_chunk' ? 'user' : 'assistant'
      const entry = add(row, role + ':' + row.cycle + ':' + (update.messageId ?? ''), role)
      entry.stream = role === 'assistant'
      append(entry, update.content)
    } else if (type === 'config_option_update') {
      row.model = clean(update.configOptions?.find((item) => item.category === 'model')?.currentValue, 180)
    } else return
    row.updatedAt = time
  }
  // DSH one-shot transcripts are immutable. Commit terminal results only,
  // after the parent turn's normal binding and durable flush barriers.
  // The parent can finish while a background child is still running. Retain
  // only its verified binding context, never the prompt or reply accumulator.
  afterPrompt(publish) {
    this.late = publish
    this.scheduleLate()
  }
  scheduleLate() {
    if (!this.late || this.scheduled) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      if (!this.late || !this.connection?.isTransportAvailable) return
      const results = this.projections(true)
      if (results.length) this.late(results)
    })
  }
  projections(reserve = false) {
    const results = []
    for (const row of this.rows.values()) {
      if (
        row.replay ||
        row.state !== 'completed' ||
        !row.completion ||
        row.projected ||
        row.completion.claimed
      )
        continue
      if (
        row.parent &&
        !row.parent.projected &&
        !results.some((result) => result.vendorChildId === row.parent.native)
      )
        continue
      const messages = [...row.messages]
      const run = messages.slice(messages.findIndex(([id]) => id === row.runOffset) + 1).map(([, msg]) => msg)
      const result = clean(run.findLast((msg) => (msg.handback || msg.stream) && msg.text)?.text)
      if (!result) continue
      const snapshot = this.snapshot(row)
      const completion = row.completion
      if (reserve) completion.claimed = true
      results.push({
        profileKind: this.engine,
        vendorChildId: row.native,
        vendorDelegationKey: completion.key,
        label: snapshot.title,
        status: 'completed',
        projectionEligible: true,
        task: {
          text: clean(run.find((msg) => msg.role === 'user')?.text) || snapshot.task || snapshot.title,
          source: 'vendor-meta',
        },
        result: { text: result, source: 'verbatim-child-final', completeness: 'final-output' },
        timing: {
          observedStartedAt: row.startedAt,
          observedCompletedAt: completion.time,
          source: 'client-observed',
        },
        ...(row.model ? { model: { id: row.model } } : {}),
        depth: row.depth,
        parentProjection: () => row.parent?.projected,
        projected: (sessionId) => {
          if (completion !== row.completion) return
          row.projected = sessionId
          this.save(row)
          this.scheduleLate()
        },
      })
    }
    return results
  }
}
