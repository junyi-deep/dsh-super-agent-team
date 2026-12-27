// Bundled next to the pinned adapter. No settings values enter the profile,
// launch fingerprint, event payload, logs, or durable session binding.
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

function settingsPath(profile) {
  if (profile?.args?.[1] !== 'claude-agent-acp') return
  const env = profile.env ?? {}
  const dir =
    env.CLAUDE_CONFIG_DIR ||
    process.env.CLAUDE_CONFIG_DIR ||
    join(env.HOME || env.USERPROFILE || homedir(), '.claude')
  if (isAbsolute(dir)) return join(dir, 'settings.json')
}

function fingerprint(file) {
  const settings = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const entries = Object.entries(settings.env ?? {})
    .filter(([name]) =>
      /^(ANTHROPIC_(.*MODEL.*|BASE_URL|API_KEY|AUTH_TOKEN)|CLAUDE_CODE_SUBAGENT_MODEL)$/.test(name),
    )
    .sort(([a], [b]) => a.localeCompare(b))
  return createHash('sha256')
    .update(JSON.stringify([settings.model, settings.availableModels, settings.modelOverrides, entries]))
    .digest('hex')
}

// Check metadata instead of holding a handle to settings.json. CC Switch
// replaces the file atomically on Windows. Also check at turn admission so
// sending immediately after a switch doesn't race the background poll.
export class ClaudeSettings {
  stale = new WeakMap()
  admitted = new WeakMap()
  refreshing = new WeakSet()
  attempted = new WeakMap()
  revision = 0

  constructor(adapter, notify, warn) {
    this.adapter = adapter
    this.notify = notify
    this.warn = warn
    this.scan()
  }

  start() {
    this.timer = setInterval(() => {
      try {
        this.tick()
      } catch {
        if (!this.closed) this.warn('Claude 配置检查未完成，将稍后重试。')
      }
    }, 1000)
    this.timer.unref()
  }

  close() {
    clearInterval(this.timer)
    this.closed = true
  }

  scan() {
    const a = this.adapter
    if (this.closed || a.closing) return
    const file = settingsPath(a.readConfig())
    if (!file || a.executionHost() !== 'local') return
    let digest
    try {
      const stat = statSync(file, { bigint: true, throwIfNoEntry: false })
      if (stat && (!stat.isFile() || stat.size > 4_194_304n)) return
      const key = stat ? [file, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(':') : 'missing'
      if (this.key === key) return
      // Ignore a transient unlink during replace, and retry a partial write.
      if (!stat && this.key !== undefined) return
      digest = stat ? fingerprint(file) : 'missing'
      this.key = key
    } catch {
      return
    }
    const previous = this.digest
    this.digest = digest
    if (previous === undefined || previous === digest) return
    const revision = ++this.revision
    for (const runtime of a.runtimes.values()) this.stale.set(runtime, revision)
    const route = 'acp-' + a.profileId
    // Detach the entire probe, including any in-flight old result. A cache
    // eviction alone can rejoin a pending request for the previous provider.
    a.models.probeGeneration = undefined
    void a
      .listModels(route)
      .then(() => {
        if (!this.closed && revision === this.revision) this.notify(route)
      })
      .catch(() => {
        if (!this.closed && revision === this.revision)
          this.warn('Claude 模型列表刷新失败，可在 ACP 设置中重新检查。')
      })
  }

  begin(id) {
    this.scan()
    const runtime = this.adapter.runtimeForSession(id)
    if (runtime) this.admitted.set(runtime, this.revision)
  }

  // The adapter calls this inside its existing control lock or admitted
  // handoff. The ordinary restore path will load the original session ID.
  async beforeUse(id, runtime, proof) {
    const revision = this.stale.get(runtime)
    if (!revision || (proof && (proof.step !== 1 || this.admitted.get(runtime) < revision))) return
    if (runtime.cancelledSessionRefreshPending) {
      // A cancelled connection already goes through the adapter's cold restore.
      this.stale.delete(runtime)
      return
    }
    if (runtime.isBusy || runtime.hostSettlementPending || runtime.hasRetainedHostFeedback?.())
      throw new Error('Claude 上一轮尚未结束，请稍后重试。')
    this.adapter.sessionControls.markConfirmedUserModeForRestore(id, runtime, true)
    await runtime.closeForReplacement()
    if (this.stale.get(runtime) === revision) this.stale.delete(runtime)
  }

  tick() {
    this.scan()
    const a = this.adapter
    if (!this.revision || this.closed || a.closing) return
    for (const [key, runtime] of a.runtimes) {
      const revision = this.stale.get(runtime)
      if (
        !revision ||
        this.refreshing.has(runtime) ||
        this.attempted.get(runtime) === revision ||
        !runtime.acpSessionId
      )
        continue
      const id = key.slice(0, key.lastIndexOf(':'))
      if (!this.idle(id, runtime)) continue
      this.refreshing.add(runtime)
      this.attempted.set(runtime, revision)
      void a.sessionControls
        .serializeSessionControlWrite(id, (owner) => this.reconnect(id, runtime, owner))
        .catch(() => {
          if (!this.closed) this.warn('Claude 会话刷新未完成，将在下次发送时重新检查原会话。')
        })
        .finally(() => this.refreshing.delete(runtime))
    }
  }

  idle(id, runtime) {
    const a = this.adapter
    return (
      !this.closed &&
      !a.closing &&
      !runtime.isBusy &&
      !runtime.hostSettlementPending &&
      !runtime.cancelledSessionRefreshPending &&
      !runtime.hasRetainedHostFeedback?.() &&
      !a.handoffs.has(id) &&
      ![...a.pendingRecoveries].some((op) => op.sessionId === id) &&
      !a.continuity.settlements.status(id) &&
      a.sessionOf(id)?.facts.turnOpen === false &&
      a.runtimeForSession(id) === runtime
    )
  }

  async reconnect(id, runtime, owner) {
    const a = this.adapter
    if (!a.sidecar || !owner || !this.idle(id, runtime)) return
    const lifetime = a.sessionOperationLifetime(id, owner)
    try {
      const lookup = await a.sidecar.readLatestBinding(id)
      const recovery = a.recoveryStateFallback(id) ?? (await a.sidecar.readRecoveryState(id))
      if (
        lookup?.status !== 'ok' ||
        (recovery && (recovery.kind !== 'healthy' || recovery.lastUserAction === 'rebind-blank'))
      )
        return
      const binding = lookup.binding
      const session = a.sessionOf(id)
      const profile = a.readConfig()
      const live = a.runtimeBindings.get(runtime)
      if (
        !profile ||
        !live ||
        live.generation !== binding.generation ||
        live.bindingEpoch !== binding.bindingEpoch ||
        live.agentSessionId !== binding.agentSessionId ||
        !this.idle(id, runtime) ||
        session?.identity !== owner ||
        a.runtimeOwners.get(runtime) !== owner ||
        a.retiringRecoveryOwners.has(owner) ||
        a.runtimes.get(id + ':' + a.launchIdentity(profile)) !== runtime ||
        binding.profileId !== a.profileId ||
        binding.provider !== 'acp-' + a.profileId ||
        !a.matchesExecutionHost(binding) ||
        binding.agentSessionId !== runtime.acpSessionId ||
        binding.canonicalCwd !== a.canonicalCwd(session.workingDirectory) ||
        (binding.workspaceId !== undefined &&
          binding.workspaceId !== session.transferLocation?.workspaceId) ||
        !this.stale.has(runtime)
      )
        return
      lifetime.signal.throwIfAborted()
      a.recovery.assertHostIdle(id)
      await this.beforeUse(id, runtime)
      lifetime.signal.throwIfAborted()
      await a.recovery.restoreBinding(id, runtime, binding, lifetime.signal, { requireFreshConfig: true })
      lifetime.signal.throwIfAborted()
      if (
        runtime.acpSessionId !== binding.agentSessionId ||
        a.runtimeForSession(id) !== runtime ||
        a.sessionOf(id)?.identity !== owner
      )
        return
      a.runtimeBindings.set(runtime, binding)
      await a.sessionControls.restoreConfirmedUserMode(id, runtime, binding)
      await a.persistRuntimeSnapshot(id, runtime)
    } finally {
      lifetime.dispose()
      a.controlsChanged?.(id)
    }
  }
}
