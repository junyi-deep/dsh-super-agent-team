// The old process may have exited after beginDispatch but before it could
// record a disconnect. Only project this into the UI. The native reconnect
// checks the binding and owns any subsequent durable state transition.
export async function interruptedRecovery(store, sessionId, state, startedAt) {
  if (
    state?.kind !== 'healthy' ||
    state.dshSessionId !== sessionId ||
    !state.acpSessionId ||
    state.lastUserAction === 'rebind-blank'
  )
    return state
  const key = await store.readUncertainDispatchKey(sessionId)
  if (!key) return state
  const pending = await store.readDispatch(sessionId, key)
  if (
    pending?.state !== 'dispatch-uncertain' ||
    pending.dshSessionId !== sessionId ||
    pending.provider !== state.provider ||
    pending.key !== key ||
    !(pending.createdAt < startedAt)
  )
    return state
  return {
    ...state,
    kind: 'outcome-unknown',
    cause: 'dispatch-unconfirmed',
    disconnectedDispatchKey: key,
    updatedAt: pending.createdAt,
    lastUserAction: undefined,
  }
}

// Called only in the adapter's serialized "retry original" action. When the
// launcher changed, the native restore transaction must also see the guard
// that the recovery dock found. Do not settle the dispatch or retry a prompt.
export async function reconnectInterrupted(store, id, previous, binding, startedAt, check) {
  const view = await interruptedRecovery(store, id, previous, startedAt)
  if (
    view === previous ||
    view.provider !== binding.provider ||
    view.acpSessionId !== binding.agentSessionId ||
    view.generation !== binding.generation
  )
    return previous
  const current = await store.readRecoveryState(id)
  const pending = await store.readUncertainDispatchKey(id)
  check()
  if (JSON.stringify(current) !== JSON.stringify(previous) || pending !== view.disconnectedDispatchKey)
    throw new Error('The ACP recovery state changed during reconnect')
  const interrupted = { ...view, updatedAt: Date.now(), cause: 'transport-disconnected' }
  await store.writeRecoveryState(interrupted)
  check()
  return interrupted
}

// Only the exact RequestError supplied by the adapter during session setup
// is eligible. Never forward vendor details, IDs, command paths or endpoints.
export function codexRestoreIssue(rpc) {
  if (rpc?.code !== -32600 || !rpc.data || typeof rpc.data !== 'object') return
  switch (rpc.data.reason) {
    case 'thread_active_writer':
      return 'ACP_CODEX_SESSION_IN_USE'
    case 'model_provider_mismatch':
    case 'model_provider_not_configured':
    case 'model_provider_policy_conflict':
      return 'ACP_CODEX_PROVIDER_CHANGED'
  }
}

export function codexRestoreMessage(rpc, locale, unsent) {
  if (!codexRestoreIssue(rpc)) return
  const zh = !locale || locale === 'auto' || locale.startsWith('zh')
  const message = {
    thread_active_writer: zh
      ? '另一个 Codex 客户端正在使用原会话。请先在那边关闭这条会话，再回来重试。'
      : 'Another Codex client is using this thread. Close the thread there, then retry here.',
    model_provider_mismatch: zh
      ? '当前 Codex 模型服务商与原会话不一致。请切回原服务商后重试。'
      : 'Switch back to the original Codex model provider before retrying.',
    model_provider_not_configured: zh
      ? '找不到原会话使用的 Codex 模型服务商。请恢复原配置后重试。'
      : 'Restore the missing Codex provider configuration before retrying.',
    model_provider_policy_conflict: zh
      ? '当前策略不允许使用原会话的 Codex 模型服务商。请联系管理员核对策略。'
      : 'Current policy disallows the original Codex provider. Check with your administrator.',
  }[rpc.data.reason]
  return unsent ? message + (zh ? '本条消息未发送。' : ' This message was not sent.') : message
}

// Steering belongs to the original prompt and has no second prompt ledger.
// Extend the exact pending record *before* handing the request to JSON-RPC.
// A crash or lost ACK must not make that input eligible for interruptedBefore.
// This is synchronous to keep proof verification and dispatch in the same turn.
export function reserveSteering(store, sid, key, provider, next) {
  return store.transaction(() => {
    const row = store.stmtGetDispatch.get(sid, key)
    if (row?.state === 'settled') return false
    const stale = () => {
      throw new Error('ACP steering input changed or was already dispatched')
    }
    if (!row || row.state !== 'dispatch-uncertain' || row.provider !== provider || !row.provenance) stale()
    const proof = JSON.parse(row.provenance)
    const priorSeq = proof.steeringSeq ?? proof.startSeq
    const valid = (ids) =>
      Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string' && id.length)
    if (
      !Number.isSafeInteger(next?.turn) ||
      proof.turn !== next.turn ||
      !Number.isSafeInteger(next.startSeq) ||
      !Number.isSafeInteger(priorSeq) ||
      next.startSeq <= priorSeq ||
      !valid(proof.acceptedMessageIds) ||
      !valid(next.acceptedMessageIds) ||
      !next.acceptedMessageIds.includes(next.anchorMessageId)
    )
      stale()
    const ids = [...proof.acceptedMessageIds, ...next.acceptedMessageIds]
    if (new Set(ids).size !== ids.length) stale()
    const value = JSON.stringify({
      ...proof,
      acceptedMessageIds: ids,
      steeringSeq: next.startSeq,
      steeringAnchor: next.anchorMessageId,
    })
    if (value.length > 32_768) stale()
    const result = store
      .ensureDb()
      .prepare(
        "UPDATE dispatch_ledger SET provenance = ? WHERE dsh_session_id = ? AND dispatch_key = ? AND state = 'dispatch-uncertain'",
      )
      .run(value, sid, key)
    if (Number(result.changes) !== 1) stale()
    return true
  })
}
