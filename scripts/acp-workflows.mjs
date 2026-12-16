// One intent per live DSH session. The ACP binding and admitted turn guard
// against replay into a replacement session or the next step of the same turn.
// Embedded in the pinned adapter at build time, with no imports at runtime.
export class DeferredWorkflows {
  pending = new WeakMap()

  accepts(option, value) {
    if (option?.type === 'boolean') return typeof value === 'boolean'
    return (
      option?.type === 'select' &&
      (value === 'on' || value === 'off') &&
      option.options.some((entry) =>
        'options' in entry ? entry.options.some((item) => item.value === value) : entry.value === value,
      )
    )
  }

  schedule(session, runtime, value) {
    const turn = session.facts.openSteps.at(-1)?.turn
    const option = runtime?.configOptions?.find((o) => o.id === 'ultracode')
    if (
      !session.facts.turnOpen ||
      !Number.isInteger(turn) ||
      !runtime?.acpSessionId ||
      !this.accepts(option, value)
    )
      throw new Error('当前会话无法预设动态工作流，请稍后重试。')
    if (option.currentValue === value && !this.pending.get(session.identity)?.applying)
      this.pending.delete(session.identity)
    else this.pending.set(session.identity, { turn, value, binding: runtime.acpSessionId })
  }

  snapshot(session, runtime, view) {
    const next = this.pending.get(session?.identity)
    if (!next || next.binding !== runtime?.acpSessionId || view.freshness !== 'live') return view
    const state = next.value === true || next.value === 'on' ? 'On' : 'Off'
    // Keep currentValue truthful for other consumers and the menu checkmark.
    return {
      ...view,
      configOptions:
        view.configOptions?.map((option) =>
          option.id === 'ultracode' ? { ...option, name: 'Ultracode · Next: ' + state } : option,
        ) ?? null,
    }
  }

  async apply(session, runtime, turn, signal) {
    const owner = session?.identity
    const next = this.pending.get(owner)
    if (!next || !Number.isInteger(turn) || turn <= next.turn) return
    if (next.binding !== runtime.acpSessionId) {
      this.pending.delete(owner)
      return
    }
    const option = () => runtime.configOptions?.find((o) => o.id === 'ultracode')
    signal?.throwIfAborted()
    next.applying = true
    try {
      if (!this.accepts(option(), next.value))
        throw new Error('当前模型不再支持动态工作流，请检查模型后重试。')
      if (option().currentValue !== next.value)
        await runtime.setConfigOption('ultracode', next.value, undefined, signal)
      if (runtime.acpSessionId !== next.binding || option()?.currentValue !== next.value)
        throw new Error('Claude 未确认动态工作流设置，本轮未发送。')
    } finally {
      // A rejected setting must not silently retry or block every future turn.
      if (this.pending.get(owner) === next) this.pending.delete(owner)
    }
  }
}

// Called only from the bundled ACP menu, after its native access checks.
export function allowNextWorkflow(groups, snapshot, running, writable) {
  if (
    !running ||
    !writable ||
    snapshot.profileId !== 'claude' ||
    snapshot.freshness !== 'live' ||
    snapshot.preselection
  )
    return false
  const group = groups.find((g) => g.id === 'config:ultracode')
  if (!group) return false
  for (const choice of group.choices) choice.disabled = false
  return true
}
