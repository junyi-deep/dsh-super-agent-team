import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { inject } from '../src/host/index.ts'
import { NativeHost } from '../src/host/runtime.ts'
import type { AgentBridgeV1 } from '../src/shared/bridge.ts'
import { engine } from '../src/shared/schema.ts'

const provider = 'acp-dev'
const spawn = { action: 'spawn', workspace: 'w', provider } as const
const events = [
  { type: 'user/message', time: 15, data: { id: 'message' } },
  { type: 'assistant/message', time: 19, data: { message: { content: [{ type: 'text', text: 'ok' }] } } },
  { type: 'turn/end', time: 24, data: { reason: { kind: 'completed' } } },
] as unknown as SessionEvent[]

// Exercise Team through Cordis and only the optional, versioned interface.
// The fixture has no adapter, provider implementation or external processes.
function fixture(t: TestContext, onResolve = async () => {}) {
  const ctx = new Context()
  const selected: unknown[] = []
  const created: string[] = []
  const awake = new Set<string>()
  const sync: string[] = []
  const services: Record<string, unknown> = {
    llm: {
      listProviders: () => [{ id: provider }, { id: 'account' }],
      listModels: async () => [{ id: 'a' }, { id: 'b' }],
      resolveCallConfig: onResolve,
    },
    sessions: { get: (id: string) => (awake.has(id) ? {} : undefined) },
    sessionController: {
      list: async () => ({
        items: [
          {
            sessionId: 'sid',
            projections: { values: { modelSelection: { next: { provider, model: 'a' } } } },
          },
        ],
      }),
      create: async ({ sessionId }: { sessionId: string }) => {
        created.push(sessionId)
        return { sessionId }
      },
      resolveAgent: async (id: string) => {
        awake.add(id)
        return { agent: { model: { select: (value: unknown) => selected.push(value) } } }
      },
    },
    workspaceRegistry: {
      environments: { mainDirectory: () => '/work' },
      list: () => [{ id: 'w', defaultEnvironmentId: 'env', sessionIds: ['sid'] }],
      archivedSessionIds: [],
    },
    subagents: { listDescendants: async () => [] },
  }
  for (const key of inject) ctx.provide(key as never, (services[key] ?? {}) as never)
  const host = new NativeHost(ctx, new AbortController().signal)
  async function attach(overrides: Partial<AgentBridgeV1> = {}) {
    const api: AgentBridgeV1 = {
      version: 1,
      describe: (id) => (id === provider ? { engine: 'codex' } : undefined),
      resolveSelection: (id, models, preference) =>
        id === provider && (!preference || models.includes(preference)) ? (preference ?? 'b') : undefined,
      canDispatch: async (id, sid) => id === provider && awake.has(sid),
      verifyTurn: async (sid, mid, id) =>
        sid === 'sid' && mid === 'message' && id === provider ? 'verified' : 'unknown',
      syncChildren: async (id) => {
        sync.push(id)
      },
      ...overrides,
    }
    const scope = ctx.plugin({
      name: 'optional-bridge-fixture',
      apply(child) {
        child.provide('agentBridgeV1', api)
      },
    })
    await scope
    t.after(async () => {
      await scope.dispose()
    })
    return () => scope.dispose()
  }
  return { host, awake, selected, created, sync, attach }
}

test('Team alone keeps native models available and never routes an external member through DSH', async (t) => {
  const { host, selected, awake, sync } = fixture(t)
  assert.equal(engine('acp-dsh'), 'external')
  assert.equal(engine('acp-unknown'), 'external')
  assert.equal(await host.canDispatch('account', 'sid'), true)
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.match((await host.catalog()).sessions[0]!.unavailable!, /Agent Bridge/)
  assert.equal(host.resolveSelection(provider, ['a', 'b']), undefined)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  assert.equal((await host.result('sid', events, 'message', 'account')).status, 'completed')
  await assert.rejects(host.create(spawn), /Agent Bridge/)
  assert.equal(awake.size, 0)
  await host.create({ ...spawn, provider: 'account' })
  assert.deepEqual(selected, [{ provider: 'account', model: 'a' }])
  assert.deepEqual(await host.children('sid'), [])
  assert.deepEqual(sync, [])
})

test('a live V1 service supplies Team model choices, child sync and exact session receipts', async (t) => {
  const { host, awake, selected, sync, attach } = fixture(t)
  const detach = await attach()
  assert.equal((await host.catalog()).sessions[0]!.engine, 'codex')
  assert.equal(await host.canDispatch(provider, 'sid'), true)
  assert.equal(awake.has('sid'), true)
  assert.equal(host.resolveSelection(provider, ['a', 'b'], 'a'), 'a')
  assert.equal(host.resolveSelection(provider, ['a', 'b'], 'missing'), undefined)
  await host.create(spawn)
  assert.deepEqual(selected, [{ provider, model: 'b' }])
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'completed')
  assert.equal((await host.result('other', events, 'message', provider)).status, 'unknown')
  await host.children('sid')
  assert.deepEqual(sync, ['sid'])
  await detach()
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  assert.equal(host.resolveSelection(provider, ['a', 'b']), undefined)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  await host.children('sid')
  assert.deepEqual(sync, ['sid'])
  await attach()
  assert.equal(await host.canDispatch(provider, 'sid'), true)
})

test('Team wakes a blank ACP session through its own DSH services before verifying its first receipt', async (t) => {
  const { host, attach, awake } = fixture(t)
  let bound = false
  await attach({
    verifyTurn: async (sid, mid, id) =>
      bound && sid === 'new' && mid === 'message' && id === provider ? 'verified' : 'unknown',
  })
  assert.equal(await host.canDispatch(provider, 'new'), true)
  assert.equal(awake.has('new'), true)
  assert.equal((await host.result('new', events, 'message', provider)).status, 'unknown')
  bound = true
  assert.equal((await host.result('new', events, 'message', provider)).status, 'completed')
})

test('revoking a provider or a turn permission cannot release a completed ACP answer', async (t) => {
  const { host, attach } = fixture(t)
  let active = true
  await attach({
    describe: () => (active ? { engine: 'codex' } : undefined),
    canDispatch: async () => false,
    verifyTurn: async () => 'failed',
  })
  assert.equal(await host.canDispatch(provider, 'sid'), false)
  const denied = await host.result('sid', events, 'message', provider)
  assert.equal(denied.status, 'failed')
  assert.doesNotMatch(denied.text, /ok/)
  active = false
  assert.match((await host.catalog()).sessions[0]!.unavailable!, /Agent Bridge/)
  assert.equal(host.resolveSelection(provider, ['a', 'b']), undefined)
  assert.equal((await host.result('sid', events, 'message', provider)).status, 'unknown')
  await assert.rejects(host.create(spawn), /Agent Bridge/)
  assert.equal(await host.canDispatch('account', 'sid'), true)
})

test('failed and incompatible services cannot release ACP work or leak unverified results', async (t) => {
  const { host, attach } = fixture(t)
  const unavailable = async (): Promise<never> => {
    throw Error('private failure')
  }
  for (const service of [{ canDispatch: unavailable, verifyTurn: unavailable }, { version: 2 as never }]) {
    const detach = await attach(service)
    assert.equal(await host.canDispatch(provider, 'sid'), false)
    const result = await host.result('sid', events, 'message', provider)
    assert.equal(result.status, 'unknown')
    assert.doesNotMatch(result.text, /ok|private/)
    assert.equal(await host.canDispatch('account', 'sid'), true)
    await detach()
  }
})

test('Team discards in-flight dispatch and receipt approvals after a V1 service is replaced', async (t) => {
  const { host, attach } = fixture(t)
  const check = Promise.withResolvers<boolean>()
  const started = Promise.withResolvers<void>()
  const receipt = Promise.withResolvers<'verified'>()
  const detach = await attach({
    canDispatch: async () => {
      started.resolve()
      return check.promise
    },
    verifyTurn: async () => receipt.promise,
  })
  const admitted = host.canDispatch(provider, 'sid')
  await started.promise
  const output = host.result('sid', events, 'message', provider)
  await detach()
  await attach()
  check.resolve(true)
  receipt.resolve('verified')
  assert.equal(await admitted, false)
  assert.equal((await output).status, 'unknown')
  assert.equal(await host.canDispatch(provider, 'sid'), true)
})

test('replacing the service during model validation cannot create a stale ACP member', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { host, attach, created } = fixture(t, async () => {
    started.resolve()
    await release.promise
  })
  const detach = await attach()
  const pending = host.create(spawn)
  await started.promise
  await detach()
  await attach()
  release.resolve()
  await assert.rejects(pending, /已断开/)
  assert.deepEqual(created, [])
  const fresh = await host.create(spawn)
  assert.deepEqual(created, [fresh])
})
