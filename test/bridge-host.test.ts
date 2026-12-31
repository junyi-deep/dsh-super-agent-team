import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Context, type Events } from '@deepseek-ai/cordis'
import { createUserMessage, type UserMessage } from '@deepseek-ai/dsh-llm'
import * as team from '../src/host/index.ts'
import * as teamRpc from '../src/shared/remote.ts'

// Simulate an independent pre-step handler that restores a command or consumes
// a delegation. Team must ignore both, even if the final text looks actionable.
const bridge = {
  name: 'command-fixture',
  apply(scope: Context) {
    scope.on(
      'agent/pre-step',
      async (_, next) => {
        const result = await next()
        if (result.kind !== 'enter') return result
        const first = result.messages[0]
        if (!first || first.source.kind !== 'user' || !('rpcId' in first.source)) return result
        if (first.source.rpcId !== 'sat-command-id' && first.source.rpcId !== 'delegate') return result
        const content = [{ type: 'text' as const, text: '编排：创建团队' }]
        return { ...result, messages: [{ ...first, content }, ...result.messages.slice(1)] }
      },
      { global: true },
    )
  },
}
type Plugin = 'team' | 'bridge'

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
  for (const key of team.inject) ctx.provide(key as never, (fakes[key] ?? {}) as never)
  ctx.provide('sessionReferenceResolver' as never, {} as never)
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
  async function enter(text: string, rpcId = 'test-id', resolved = false) {
    const messages: UserMessage[] = [
      createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'user', rpcId } as UserMessage['source'],
      }),
    ]
    if (resolved)
      messages.push({ source: { kind: 'session-reference' }, content: [] } as unknown as UserMessage)
    const payload = {
      agent: {
        id: 'source',
        session: {
          header: {},
          snapshotEvents: () => [],
        },
      },
      signal,
      messages,
      step: 1,
      turn: 1,
      modelSelection: model,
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
  }
}

test('Team owns only the board, native team tool and team RPCs without Bridge', async (t) => {
  const { ctx, tools, domains, registrations, disableOwner } = await fixture(t, ['team'])
  assert.deepEqual([...registrations], [teamRpc.bundleName])
  assert.deepEqual([...tools], ['super_team'])
  assert.deepEqual([...domains], ['super_agent_team'])
  assert.equal(ctx.get('agentBridgeRemote' as never, false), undefined)
  assert.equal(ctx.get('agentBridgeV1', false), undefined)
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
  test(first + ' first: commands and one-shot delegation never trigger a Team request', async (t) => {
    const second = first === 'team' ? 'bridge' : 'team'
    const { ctx, registrations, tools, enter, stop } = await fixture(t, [first, second])
    assert.deepEqual([...registrations], [teamRpc.bundleName])
    assert.deepEqual([...tools], ['super_team'])
    const api = ctx.superAgentTeamRemote
    const create = await api.command({ action: 'team', workspace: 'work', sid: 'lead', title: 'Review' })
    assert.ok(create.ok)
    const token = '[[sat-delegate:00000000-0000-0000-0000-000000000001]]'
    for (const [raw, rpcId] of [
      ['编排：仅编队', 'sat-command-id'],
      ['编排：创建团队 ' + token, 'delegate'],
    ] as const) {
      const result = await enter(raw, rpcId)
      assert.equal(result.length, 1)
      assert.deepEqual(result[0]?.content, [{ type: 'text', text: '编排：创建团队' }])
    }
    assert.deepEqual((await api.snapshot()).planningSessions, [])
    await stop('bridge')
    assert.equal((await api.snapshot()).sessions.length, 2)
    assert.deepEqual([...registrations], [teamRpc.bundleName])
    await stop('team')
    assert.equal(registrations.size, 0)
  })
}

test('without Bridge, native references stay read-only and explicit sends reach the named Bot once', async (t) => {
  const { ctx, enter } = await fixture(t, ['team'])
  const api = ctx.superAgentTeamRemote
  const create = await api.command({ action: 'team', workspace: 'work', sid: 'lead', title: 'Review' })
  assert.ok(create.ok)
  // DSH encodes the session ID "lead" in the link, independently of its editable label.
  const mention = '@[review](dsh-session:ImxlYWQi)'
  await enter('@review 普通引用', 'citation', true)
  await enter(mention + ' 核对')
  assert.deepEqual((await api.snapshot()).data.jobs, [])
  const prompt = mention + ' 发送消息：核对'
  await enter(prompt, 'explicit')
  await enter(prompt, 'explicit')
  const { data } = await api.snapshot()
  assert.equal(data.jobs.length, 1)
  assert.equal(data.jobs[0]!.sid, 'lead')
  assert.equal(data.jobs[0]!.body, '核对')
})

test('Team publishes only its own wire descriptors and service key', () => {
  assert.equal(teamRpc.serviceKey, 'superAgentTeamRemote')
  assert.equal(teamRpc.namespace, 'superAgentTeam')
  assert.equal(teamRpc.bundleName, 'dsh-super-agent-team')
  for (const d of teamRpc.contribution.descriptors) {
    assert.equal(d.service, teamRpc.serviceKey)
    assert.equal(d.namespace, teamRpc.namespace)
    assert.equal(d.id, teamRpc.bundleName + '#' + teamRpc.namespace + '/' + d.method)
  }
  assert.deepEqual(teamRpc.contribution.descriptors.map((d) => d.method).sort(), [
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
