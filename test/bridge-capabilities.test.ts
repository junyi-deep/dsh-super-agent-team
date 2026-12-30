import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { setImmediate as tick } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { NativeHost } from '../src/host/runtime.ts'
import { engine } from '../src/shared/schema.ts'
import { checkBridgeMigration } from '../src/host/bridge-migration.ts'
import { registerBridgeCapabilities } from '../src/host/bridge-capabilities.ts'
import { profileEngine } from '../src/host/local-agents.ts'

test('Bridge detects legacy patch selectors before applying config, without touching unrelated settings', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bridge-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const patchPath = join(dir, 'cordis.patch.yml')
  const profile = { patchPath }
  writeFileSync(patchPath, '- id: dsh-acp-adapter\n  config: { agents: {} }\n')
  checkBridgeMigration(profile, dir, false)
  writeFileSync(patchPath, '- id: sat-acp\n  name: dsh-super-agent-team/acp\n  config: { agents: {} }\n')
  assert.throws(() => checkBridgeMigration(profile, dir, false), /迁移/)
  writeFileSync(patchPath, '- id: sat-acp\n  name: dsh-agent-bridge/acp\n  config: { agents: {} }\n')
  checkBridgeMigration(profile, dir, true)
  const db = new DatabaseSync(join(dir, 'sidecar.sqlite'))
  try {
    db.exec(
      "CREATE TABLE profile_instances (profile_id TEXT, present INTEGER, incarnation TEXT); INSERT INTO profile_instances VALUES ('my-agent', 1, 'id-123')",
    )
    assert.throws(() => checkBridgeMigration(profile, dir, false), /恢复/)
    checkBridgeMigration(profile, dir, true)
    assert.deepEqual(
      [...db.prepare('SELECT * FROM profile_instances').iterate()].map((r) => ({ ...r })),
      [{ profile_id: 'my-agent', present: 1, incarnation: 'id-123' }],
    )
  } finally {
    db.close()
  }
})

test('another profile may initialize only an unused sidecar with the four factory profiles', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bridge-'))
  const db = new DatabaseSync(join(dir, 'sidecar.sqlite'))
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const check = () => checkBridgeMigration({ home: dir }, dir, false)
  db.exec(`
    CREATE TABLE profile_instances (profile_id TEXT PRIMARY KEY, present INTEGER, incarnation TEXT);
    INSERT INTO profile_instances VALUES ('claude',1,NULL), ('codex',1,NULL), ('opencode',1,NULL), ('pi',1,NULL);
    CREATE TABLE native_fork_scope (singleton INTEGER PRIMARY KEY, scope_id TEXT);
    INSERT INTO native_fork_scope VALUES (1, 'scope');
  `)
  assert.throws(check, /恢复/)
  db.exec(`
    CREATE TABLE bindings (dsh_session_id TEXT);
    CREATE TABLE dispatch_ledger (id TEXT);
    CREATE TABLE recovery_states (id TEXT);
    CREATE TABLE session_handoffs (id TEXT);
  `)
  assert.equal(check(), 'unused-defaults')
  for (const table of ['bindings', 'dispatch_ledger', 'recovery_states', 'session_handoffs']) {
    db.exec(`INSERT INTO ${table} VALUES ('in-use')`)
    assert.throws(check, /恢复/)
    db.exec(`DELETE FROM ${table}`)
  }
  db.exec("UPDATE profile_instances SET incarnation='retired' WHERE profile_id='pi'")
  assert.throws(check, /恢复/)
  db.exec("UPDATE profile_instances SET incarnation=NULL, present=0 WHERE profile_id='pi'")
  assert.throws(check, /恢复/)
  db.exec("UPDATE profile_instances SET present=1, profile_id='custom' WHERE profile_id='pi'")
  assert.throws(check, /恢复/)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profile_instances').get()?.n, 4)
})

test('custom profiles never implicitly claim the DSH execution route', () => {
  assert.equal(engine('acp-dsh'), 'external')
  assert.equal(engine('acp-unknown'), 'external')
  assert.equal(profileEngine('custom', { command: 'something' }), 'external')
  assert.equal(profileEngine('custom', { command: 'something', runtime: 'codex' }), 'codex')
  assert.equal(profileEngine('custom', { command: '/opt/opencode' }), 'opencode')
  assert.equal(profileEngine('custom', { command: 'pi-acp' }), 'pi')
})

test('optional capability lifetime, dispatch guard and exact permission receipts on a live Cordis scope', async (t) => {
  const ctx = new Context()
  const provider = 'acp-dev'
  const events = [
    { type: 'user/message', time: 15, data: { id: 'message' } },
    { type: 'assistant/message', time: 19, data: { message: { content: [{ type: 'text', text: 'ok' }] } } },
    { type: 'turn/end', time: 24, data: { reason: { kind: 'completed' } } },
  ] as unknown as SessionEvent[]
  const session = { requestHeader: () => ({ config: { provider } }), snapshotEvents: () => events }
  const host = new NativeHost(ctx, new AbortController().signal)
  const services = {
    llm: { listProviders: () => [{ id: provider }] },
    sessions: { get: () => session },
    satLocalAgents: { kind: () => 'codex' },
    sessionController: {
      list: async () => ({
        items: [
          {
            sessionId: 'sid',
            projections: { values: { modelSelection: { next: { provider, model: 'a' } } } },
          },
        ],
      }),
    },
    workspaceRegistry: {
      environments: {
        mainDirectory: (id: string) => {
          assert.equal(id, 'env')
          return '/work'
        },
      },
      list: () => [{ id: 'w', defaultEnvironmentId: 'env', sessionIds: ['sid'] }],
      archivedSessionIds: [],
    },
  }
  for (const [key, value] of Object.entries(services)) ctx.provide(key as never, value as never)
  let allowed = true,
    bound = provider,
    healthy = true,
    calls = 0
  const adapter = {
    name: 'fixture',
    apply(c: Context) {
      c.provide(
        'dshAcp' as never,
        {
          backendOf: async () => ({ state: 'established', provider: bound, acpBinding: true }),
          recoverySnapshot: async (dshSessionId: string) => ({
            dshSessionId,
            kind: healthy ? 'healthy' : 'outcome-unknown',
            provider: bound,
          }),
          auditTimeline: async (sessionId: string) => ({
            sessionId,
            snapshotHead: 1,
            entries: allowed ? [] : [{ kind: 'permission', status: 'deny', time: 20 }],
            hasMore: false,
          }),
        } as never,
      )
    },
  }
  const bridge = ctx.plugin({
    name: 'bridge-fixture',
    apply(c: Context) {
      registerBridgeCapabilities(c, {
        sync: async () => {
          calls++
        },
      })
    },
  })
  await bridge
  t.after(async () => {
    await bridge.dispose()
  })
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.equal(await host.canDispatch('account', 'sid'), true)
  assert.match((await host.catalog()).sessions[0]!.unavailable!, /Agent Bridge/)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  const adapterScope = ctx.plugin(adapter)
  await adapterScope
  await tick()
  const service = ctx.agentBridgeV1
  assert.equal((await host.catalog()).sessions[0]!.engine, 'codex')
  assert.equal(await host.canDispatch(provider, 'sid'), true)
  assert.equal(host.resolveSelection(provider, ['a', 'b']), 'dsh-acp:current-config')
  assert.equal(host.resolveSelection(provider, ['a', 'b'], 'missing'), undefined)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'completed')
  await service.syncChildren('sid')
  assert.equal(calls, 1)
  allowed = false
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'failed')
  healthy = false
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  healthy = true
  bound = 'acp-other'
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  await adapterScope.dispose()
  await tick()
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.equal(service.describe(provider), undefined)
  bound = provider
  const restored = ctx.plugin(adapter)
  await restored
  await tick()
  assert.equal(await host.canDispatch(provider, 'sid'), true)
  await restored.dispose()
})

test('Team can wake a new ACP member through its own declared DSH services, then verify its first receipt', async () => {
  const { inject } = await import('../src/host/index.ts')
  const ctx = new Context()
  let awake = false
  let bound = false
  const provider = 'acp-claude'
  const events = [
    { type: 'user/message', time: 8, data: { id: 'first' } },
    { type: 'assistant/message', time: 9, data: { message: { content: [{ type: 'text', text: 'OK' }] } } },
    { type: 'turn/end', time: 10, data: { reason: { kind: 'completed' } } },
  ] as unknown as SessionEvent[]
  const session = {
    requestHeader: () => (bound ? { config: { provider } } : undefined),
    snapshotEvents: () => events,
  }
  const services: Record<string, unknown> = {
    llm: { listProviders: () => [{ id: provider }] },
    sessions: { get: () => (awake ? session : undefined) },
    workspaceRegistry: { archivedSessionIds: [] },
    sessionController: {
      resolveAgent: async () => {
        awake = true
        return { agent: { session } }
      },
    },
  }
  for (const key of inject) ctx.provide(key as never, (services[key] ?? {}) as never)
  ctx.provide(
    'dshAcp' as never,
    {
      backendOf: async () =>
        bound ? { state: 'established', provider, acpBinding: true } : { state: 'blank' },
      recoverySnapshot: async (dshSessionId: string) => ({ dshSessionId, kind: 'healthy', provider }),
      auditTimeline: async (sessionId: string) => ({
        sessionId,
        entries: [],
        snapshotHead: 1,
        hasMore: false,
        unreadableRecords: 0,
      }),
    } as never,
  )
  registerBridgeCapabilities(ctx, { sync: async () => {} })
  await tick()
  const host = new NativeHost(ctx, new AbortController().signal)
  assert.equal(await host.canDispatch(provider, 'new'), true)
  assert.equal(awake, true)
  assert.equal((await host.result('new', events, 'first', provider)).status, 'unknown')
  bound = true
  assert.equal((await host.result('new', events, 'first', provider)).status, 'completed')
})
