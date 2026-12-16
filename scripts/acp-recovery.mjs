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
