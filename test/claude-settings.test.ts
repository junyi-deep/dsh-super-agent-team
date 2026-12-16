import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { ClaudeSettings } = await import(new URL('../scripts/claude-settings.mjs', import.meta.url).href)
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sat-settings-'))
  const path = join(dir, 'settings.json')
  const write = (model: string, extra = {}) => {
    writeFileSync(path + '.tmp', JSON.stringify({ env: { ANTHROPIC_DEFAULT_OPUS_MODEL: model }, ...extra }))
    renameSync(path + '.tmp', path)
  }
  write('one')
  const calls: string[] = []
  const session = { identity: {}, facts: { turnOpen: false }, workingDirectory: dir }
  const runtime = {
    acpSessionId: 'original',
    isBusy: false,
    async closeForReplacement() {
      calls.push('close')
      this.acpSessionId = ''
    },
  }
  const profile = { args: ['bridge', 'claude-agent-acp'], env: { CLAUDE_CONFIG_DIR: dir } }
  const binding = {
    profileId: 'claude',
    provider: 'acp-claude',
    agentSessionId: 'original',
    canonicalCwd: dir,
  }
  const adapter = {
    profileId: 'claude',
    readConfig: () => profile,
    executionHost: () => 'local',
    runtimes: new Map([['id:generation', runtime]]),
    runtimeOwners: new Map([[runtime, session.identity]]),
    runtimeBindings: new Map([[runtime, binding]]),
    pendingRecoveries: new Set(),
    retiringRecoveryOwners: new Set(),
    handoffs: new Map(),
    continuity: { settlements: { status: () => undefined } },
    models: { probeGeneration: {} },
    async listModels() {
      assert.equal(this.models.probeGeneration, undefined)
      calls.push('probe')
      return []
    },
    runtimeForSession: () => runtime,
    sessionOf: () => session,
    sessionOperationLifetime: () => ({ signal: new AbortController().signal, dispose() {} }),
    sessionControls: {
      serializeSessionControlWrite: (_id: string, op: (owner: object) => Promise<void>) =>
        op(session.identity),
      markConfirmedUserModeForRestore() {},
      async restoreConfirmedUserMode() {
        calls.push('mode')
      },
    },
    sidecar: {
      readLatestBinding: async () => ({ status: 'ok', binding }),
      readRecoveryState: async () => ({ kind: 'healthy' }),
    },
    recoveryStateFallback: () => undefined,
    launchIdentity: () => 'generation',
    matchesExecutionHost: () => true,
    canonicalCwd: (cwd: string) => cwd,
    recovery: {
      assertHostIdle() {},
      async restoreBinding(_id: string, target: typeof runtime, saved: typeof binding) {
        calls.push('load:' + saved.agentSessionId)
        target.acpSessionId = saved.agentSessionId
      },
    },
    async persistRuntimeSnapshot() {
      calls.push('snapshot')
    },
  }
  const watcher = new ClaudeSettings(
    adapter,
    (route: string) => calls.push(route),
    () => calls.push('warn'),
  )
  t.after(() => {
    watcher.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { write, watcher, calls, runtime, session, adapter, path, binding }
}

test('atomic model edits re-probe and load the original idle Claude session exactly once', async (t) => {
  const { write, watcher, calls, path } = fixture(t)
  write('one', { theme: 'dark' })
  watcher.tick()
  writeFileSync(path, '{')
  watcher.tick()
  assert.deepEqual(calls, [])
  write('two')
  watcher.tick()
  watcher.tick()
  await flush()
  watcher.tick()
  assert.deepEqual(calls, ['probe', 'acp-claude', 'close', 'load:original', 'mode', 'snapshot'])
  watcher.close()
  write('three')
  watcher.tick()
  assert.equal(calls.length, 6)
})

test('changes during a turn wait through all steps, including gaps with no active prompt', async (t) => {
  const { write, watcher, calls, runtime, session } = fixture(t)
  session.facts.turnOpen = true
  watcher.begin('id')
  runtime.isBusy = true
  write('second')
  watcher.tick()
  runtime.isBusy = false
  await watcher.beforeUse('id', runtime, { step: 1 })
  write('third')
  watcher.tick()
  await watcher.beforeUse('id', runtime, { step: 2 })
  await flush()
  assert.ok(!calls.includes('close'))
  watcher.begin('id')
  await watcher.beforeUse('id', runtime, { step: 1 })
  await watcher.beforeUse('id', runtime, { step: 1 })
  assert.equal(calls.filter((c) => c === 'close').length, 1)
})

test('switch immediately before a new turn is detected without waiting for the timer', async (t) => {
  const { write, watcher, runtime, calls } = fixture(t)
  write('new')
  watcher.begin('id')
  await watcher.beforeUse('id', runtime, { step: 1 })
  assert.ok(calls.includes('close'))
})

test('obsolete probe completion cannot publish after a more recent settings change', async (t) => {
  const { write, watcher, adapter, calls } = fixture(t)
  const first = Promise.withResolvers<never[]>()
  adapter.listModels = () => first.promise
  write('second')
  watcher.scan()
  adapter.listModels = async () => []
  write('third')
  watcher.scan()
  await flush()
  first.resolve([])
  await flush()
  assert.deepEqual(calls, ['acp-claude'])
})

test('no automatic reconnect during recovery or for a replacement binding', async (t) => {
  const { write, watcher, calls, adapter, binding } = fixture(t)
  adapter.sidecar.readRecoveryState = async () => ({ kind: 'outcome-unknown' })
  write('two')
  watcher.tick()
  await flush()
  adapter.sidecar.readRecoveryState = async () => ({ kind: 'healthy' })
  binding.agentSessionId = 'other'
  write('three')
  watcher.tick()
  await flush()
  assert.deepEqual(calls, ['probe', 'acp-claude', 'probe', 'acp-claude'])
})

test('failed restore does not create a blank session or loop', async (t) => {
  const { write, watcher, calls, adapter } = fixture(t)
  adapter.recovery.restoreBinding = async () => {
    throw new Error('failed')
  }
  write('two')
  watcher.tick()
  await flush()
  watcher.tick()
  assert.deepEqual(calls, ['probe', 'acp-claude', 'close', 'warn'])
})
