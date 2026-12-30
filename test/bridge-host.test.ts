import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Context, type Events } from '@deepseek-ai/cordis'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import * as team from '../src/host/index.ts'
import * as bridge from '../src/host/bridge.ts'
import * as teamRpc from '../src/shared/remote.ts'
import * as bridgeRpc from '../src/shared/bridge-remote.ts'
import { mention } from '../src/shared/threads.ts'
import { snapshot } from '../src/shared/schema.ts'

type Plugin = 'team' | 'bridge'

// Both real Cordis plugins and their actual middleware run on this host. Keep
// storage, model activity and native subagents entirely inside the fixture.
async function fixture(t: TestContext, order: Plugin[]) {
  const ctx = new Context()
  const domains = new Set<string>()
  const tools = new Set<string>()
  const registrations = new Set<string>()
  const signal = new AbortController().signal
  const model = { provider: 'dsh', model: 'test' }
  const items = ['lead', 'source'].map((sessionId) => ({
    sessionId,
    cwd: '/work',
    running: false,
    blank: false,
    projections: { values: { modelSelection: { next: model } } },
  }))
  let owner = true
  let childCount = 0
  ctx.accessor('invocation', {
    get: () => (owner ? { peer: { principal: { kind: 'owner' }, signal } } : undefined),
  })
  const fakes: Record<string, unknown> = {
    typert: {
      register({ package: id }: { package: string }) {
        assert.ok(!registrations.has(id))
        registrations.add(id)
        return () => {
          registrations.delete(id)
        }
      },
    },
    tools: {
      register({ name }: { name: string }) {
        assert.ok(!tools.has(name))
        tools.add(name)
      },
    },
    storageDomain: {
      open: async ({ name }: { name: string }) => {
        assert.ok(!domains.has(name))
        domains.add(name)
        const rows = new Map<string, unknown>()
        return {
          table: () => ({
            get: (key: string) => rows.get(key),
            put: async (key: string, data: unknown) => {
              rows.set(key, data)
            },
          }),
          close: async () => {
            domains.delete(name)
          },
        }
      },
    },
    sessionController: { list: async () => ({ items }) },
    subagents: {
      getProvider: () => ({ name: 'spawn', capabilities: { agentOptions: true } }),
      startActivation: async () => {
        childCount++
        return { childId: 'child', result: Promise.resolve({ stopReason: 'cancelled' }) }
      },
    },
    workspaceRegistry: {
      environments: {
        mainDirectory: (id: string) => {
          assert.equal(id, 'env')
          return '/work'
        },
      },
      list: () => [
        { id: 'work', defaultEnvironmentId: 'env', title: 'Work', sessionIds: items.map((i) => i.sessionId) },
      ],
      archivedSessionIds: [],
    },
    llm: { listProviders: () => [{ id: 'dsh' }], listModels: async () => [{ id: 'test' }] },
    agentDefaultModel: { currentSelection: () => model },
    agents: { get: () => undefined },
  }
  const entries = { team, bridge }
  const keys = new Set(order.flatMap((id) => entries[id].inject))
  for (const key of keys) ctx.provide(key as never, (fakes[key] ?? {}) as never)
  ctx.provide('sessionReferenceResolver' as never, {} as never)
  if (order.includes('bridge')) ctx.provide('dshAcp' as never, { satNativeCommands: 1 } as never)
  const closers = new Map<Plugin, () => Promise<void>>()
  t.after(async () => {
    for (const close of closers.values()) await close()
  })
  for (const id of order) {
    const fiber = ctx.plugin(entries[id])
    await fiber
    closers.set(id, async () => {
      closers.delete(id)
      await fiber.dispose()
    })
  }

  type Input = Parameters<Events['agent/pre-step']>[0]
  async function enter(
    text: string,
    rpcId = 'test-id',
    options: { provider?: string; previous?: string; resolved?: boolean } = {},
  ) {
    const messages: UserMessage[] = [
      createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'user', rpcId } as UserMessage['source'],
      }),
    ]
    if (options.resolved)
      messages.push({ source: { kind: 'session-reference' }, content: [] } as unknown as UserMessage)
    const payload = {
      agent: {
        id: 'source',
        session: {
          requestHeader: () => (options.previous ? { config: { provider: options.previous } } : undefined),
          header: {},
          snapshotEvents: () => [],
        },
      },
      signal,
      messages,
      step: 1,
      turn: 1,
      modelSelection: { ...model, provider: options.provider ?? model.provider },
    } as unknown as Input
    const out = await ctx.waterfall('agent/pre-step', payload, async () => ({ kind: 'enter', messages }))
    return out.kind === 'enter' ? out.messages : []
  }
  return {
    ctx,
    tools,
    domains,
    registrations,
    enter,
    disableOwner: () => {
      owner = false
    },
    stop: (id: Plugin) => closers.get(id)!(),
    childCount: () => childCount,
  }
}

test('Bridge owns the command, history, delegation and session binding paths without Team', async (t) => {
  const { ctx, tools, domains, registrations, enter, disableOwner } = await fixture(t, ['bridge'])
  assert.deepEqual([...registrations], [bridgeRpc.bundleName])
  assert.deepEqual([...tools], ['super_team_history'])
  assert.deepEqual([...domains], ['super_agent_threads'])
  assert.equal(ctx.get(teamRpc.serviceKey, false), undefined)
  const api = ctx.agentBridgeRemote
  assert.deepEqual(snapshot.parse(await api.snapshot()).data.teams, [])
  assert.equal((await api.threads({ sid: 'source', action: 'find', query: '' })).rows?.[0]?.id, 'lead')
  assert.equal((await enter('编排：创建前后端成员')).length, 1)
  const read = { action: 'read', sid: 'lead', provider: 'acp-codex' } as const
  const cancel = { ...read, action: 'cancel', child: 'opaque' } as const
  assert.equal(await api.session(read), null)
  const revoked = new Set<string>()
  ctx.provide('agentBridgeChildren', {
    list: async () => [],
    cancel: async (sid, child) => {
      revoked.add(sid + child)
      return true
    },
  })
  const get = ctx.agents.get
  let origin = 'user'
  ctx.agents.get = (() => ({
    session: {
      header: {
        get origin() {
          return origin
        },
      },
      requestHeader: () => ({ config: { provider: read.provider } }),
    },
  })) as unknown as typeof get
  try {
    assert.equal(await api.session({ ...cancel, provider: 'acp-claude' }), null)
    assert.equal(await api.session({ ...cancel, sid: 'missing' }), null)
    origin = 'subagent'
    assert.equal(await api.session(cancel), null)
    origin = 'user'
    assert.equal(revoked.size, 0)
    assert.equal((await api.session(cancel))?.sent, true)
    assert.deepEqual([...revoked], ['leadopaque'])
  } finally {
    ctx.agents.get = get
  }
  disableOwner()
  await assert.rejects(api.session(read), /owner required/)
  await assert.rejects(api.session(cancel), /owner required/)
  await assert.rejects(api.snapshot(), /owner required/)
  await assert.rejects(api.scanAgents(), /owner required/)
  await assert.rejects(api.live({ action: 'find', sid: 'source', query: '' }), /owner required/)
  await assert.rejects(api.live({ action: 'read', sid: 'source' }), /owner required/)
  await assert.rejects(api.threads({ sid: 'source', action: 'find', query: '' }), /owner required/)
})

test('Team owns only the board, native team tool and team RPCs without Bridge', async (t) => {
  const { ctx, tools, domains, registrations, disableOwner } = await fixture(t, ['team'])
  assert.deepEqual([...registrations], [teamRpc.bundleName])
  assert.deepEqual([...tools], ['super_team'])
  assert.deepEqual([...domains], ['super_agent_team'])
  assert.equal(ctx.get(bridgeRpc.serviceKey, false), undefined)
  assert.ok(
    (
      await ctx.superAgentTeamRemote.command({
        action: 'team',
        workspace: 'work',
        sid: 'lead',
        title: 'Review',
      })
    ).ok,
  )
  assert.equal((await ctx.superAgentTeamRemote.bots()).length, 1)
  disableOwner()
  await assert.rejects(ctx.superAgentTeamRemote.bots(), /owner required/)
})

for (const first of ['team', 'bridge'] as const) {
  test(first + ' first: native commands and one-shot delegation never trigger a team request', async (t) => {
    const second = first === 'team' ? 'bridge' : 'team'
    const { ctx, registrations, tools, enter, stop, childCount } = await fixture(t, [first, second])
    assert.deepEqual(registrations, new Set([teamRpc.bundleName, bridgeRpc.bundleName]))
    assert.deepEqual(tools, new Set(['super_team_history', 'super_team']))
    const api = ctx.superAgentTeamRemote
    const create = await api.command({ action: 'team', workspace: 'work', sid: 'lead', title: 'Review' })
    assert.ok(create.ok)
    assert.equal((await ctx.agentBridgeRemote.snapshot()).data.teams.length, 0)
    const native = await enter('/acp-claude:run 编排：仅编队', 'sat-command-id', { provider: 'acp-claude' })
    assert.equal(native.length, 1)
    assert.deepEqual(native[0]?.content, [{ type: 'text', text: '/run 编排：仅编队' }])
    assert.equal((await enter('/acp-codex:run', 'sat-command-id', { provider: 'acp-claude' })).length, 0)
    assert.equal((await enter('@review hello', 'wrong-route', { previous: 'acp-codex' })).length, 0)
    await enter('@review 普通引用', 'citation', { resolved: true })
    await enter(mention('lead', 'review') + ' 核对')
    const { token } = await ctx.agentBridgeRemote.threads({
      action: 'delegate',
      sid: 'source',
      provider: 'dsh',
      model: 'test',
    })
    assert.ok(token)
    const delegated = await enter('编排：创建团队 ' + token, 'delegate')
    assert.equal(childCount(), 1)
    assert.deepEqual(
      delegated.map((m) => m.source.kind),
      ['user', 'super-team-transfer'],
    )
    await assert.rejects(enter('编排：创建团队 ' + token, 'duplicate'), /委派已过期/)
    assert.equal(childCount(), 1)
    assert.deepEqual((await api.snapshot()).data.jobs, [])
    const prompt = mention('lead', 'review') + ' 发送消息：核对'
    await enter(prompt, 'explicit')
    await enter(prompt, 'explicit')
    const { data } = await api.snapshot()
    assert.equal(data.jobs.length, 1)
    assert.equal(data.jobs[0]!.sid, 'lead')
    assert.equal(data.jobs[0]!.body, '核对')
    await stop(first)
    const remaining = first === 'team' ? bridgeRpc : teamRpc
    assert.deepEqual([...registrations], [remaining.bundleName])
    assert.equal((await ctx.get(remaining.serviceKey)!.snapshot()).sessions.length, 2)
  })
}

test('wire descriptor names, namespaces and service keys cannot overlap', () => {
  const ids = new Set<string>()
  for (const api of [teamRpc, bridgeRpc]) {
    for (const d of api.contribution.descriptors) {
      assert.equal(d.service, api.serviceKey)
      assert.equal(d.namespace, api.namespace)
      assert.equal(d.id, api.bundleName + '#' + api.namespace + '/' + d.method)
      assert.ok(!ids.has(d.id))
      ids.add(d.id)
    }
  }
  const methods = (api: typeof teamRpc | typeof bridgeRpc) =>
    api.contribution.descriptors.map((d) => d.method).sort()
  assert.deepEqual(methods(bridgeRpc), [
    'claudeUsage',
    'commandPreview',
    'history',
    'hostVersion',
    'live',
    'scanAgents',
    'session',
    'setDefault',
    'snapshot',
    'threads',
  ])
  assert.deepEqual(methods(teamRpc), [
    'bots',
    'command',
    'desk',
    'hostVersion',
    'overview',
    'parallel',
    'planNotice',
    'snapshot',
    'workflow',
  ])
})
