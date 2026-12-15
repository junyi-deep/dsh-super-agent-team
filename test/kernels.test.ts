import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  scanHealth,
  connectionAction,
  type Health,
  type HealthAdapter,
  agentRows,
  kernelName,
  routeFor,
  modelChoices,
  providerOption,
} from '../src/client/kernels.ts'

const groups = [
  { id: 'account', name: 'Account', models: [{ id: 'native', name: 'Native' }] },
  {
    id: 'acp-custom',
    name: 'Local',
    models: [
      { id: 'one', name: 'One', reasoning: { defaultEffort: 'high', efforts: [] } },
      { id: 'two', name: 'Two' },
    ],
  },
]

test('kernel selection respects opaque provider ids, saved models and provider effort', () => {
  assert.equal(kernelName('account', 'Account'), 'DSH · Account')
  assert.equal(kernelName('acp-custom', 'Local'), 'Local')
  assert.equal(kernelName('acp-codex'), 'Codex')
  assert.equal(routeFor(groups, 'missing'), undefined)
  assert.deepEqual(routeFor(groups, 'acp-custom', { provider: 'account', model: 'native' }), {
    provider: 'acp-custom',
    model: 'one',
    reasoningEffort: 'high',
  })
  assert.equal(routeFor(groups, 'acp-custom', { provider: 'acp-custom', model: 'two' })?.model, 'two')
})

test('settings distinguish unavailable, unconfigured and unknown agents and prefer the handshake version', () => {
  const rows = agentRows(
    groups,
    [
      {
        id: 'custom',
        name: 'Local',
        state: 'auth-required',
        version: 'cli',
        probe: { agentInfo: { version: '1.2.3' } },
      },
      { id: 'pi', name: 'Pi', state: 'unavailable', version: null, probe: {} },
    ],
    true,
    '0.3.0-rc.1',
  )
  assert.equal(rows[0]?.version, '0.3.0-rc.1')
  assert.equal(rows.find((r) => r.id === 'acp-custom')?.version, '1.2.3')
  assert.equal(rows.find((r) => r.id === 'acp-custom')?.status, '需要登录')
  assert.equal(rows.find((r) => r.id === 'acp-pi')?.status, '不可用')
  assert.equal(rows.find((r) => r.id === 'acp-codex')?.status, '未配置')
  assert.equal(agentRows([], undefined, false, '—')[1]?.status, '适配器未连接')
  assert.equal(agentRows([], undefined, true, '—')[1]?.status, '状态未知')
})

test('model menu preserves exact provider/model pairs, provider badges and reasoning levels', () => {
  const rows = modelChoices([
    ...groups,
    {
      id: 'acp-pi',
      name: 'Pi',
      models: [
        {
          id: 'kimi/k2',
          name: 'K2',
          description: 'vision',
          badge: { tone: 'success', text: 'new' },
          reasoning: { efforts: [{ id: 'hi', name: 'High' }] },
        },
      ],
    },
  ])
  assert.deepEqual(
    rows.map((r) => r.model),
    ['native', 'one', 'kimi/k2', 'two'],
  )
  assert.equal(rows[2]?.provider, 'acp-pi')
  assert.equal(rows[2]?.caption, 'kimi · K2')
  assert.equal(rows[2]?.detail, 'new · 推理 · High · vision')
  assert.equal(rows[0]?.detail, '未声明额外能力')
  assert.equal(providerOption({ id: 'acp-pi', name: 'Pi' }).caption, '')
})

test('re-scan never launches a process and prevents a retry after CLI removal', async () => {
  const row: Health = {
    id: 'codex',
    name: 'Codex',
    state: 'ready',
    executable: true,
    version: 'node',
    probe: { agentInfo: { version: 'old' } },
  }
  const acp: HealthAdapter = {
    async health(request) {
      assert.deepEqual(request, { recheck: false })
      return { ok: true, value: { providers: [row] } }
    },
  }
  for (const target of [undefined, 'codex']) {
    const { agents } = await scanHealth(
      acp,
      async () => [{ id: 'codex', cli: 'codex', found: false }],
      target,
    )
    const missing = agentRows([], agents, true, '—').find((a) => a.id === 'acp-codex')
    assert.equal(missing?.status, '未找到 codex')
    assert.equal(missing?.action, undefined)
    assert.equal(missing?.version, '—')
  }
})

test('only the selected agent gets a fresh handshake and other rows survive', async () => {
  const codex: Health = {
    id: 'work',
    name: 'Work',
    state: 'unavailable',
    executable: true,
    version: 'node',
    probe: {},
  }
  const pi: Health = { ...codex, id: 'pi', name: 'Pi', state: 'ready' }
  const calls: unknown[] = []
  const acp: HealthAdapter = {
    async health(request) {
      calls.push(request)
      return {
        ok: true,
        value: {
          providers: request.recheck
            ? [{ ...codex, state: 'ready', probe: { agentInfo: { version: '2' } } }]
            : [pi, codex],
        },
      }
    },
  }
  const scan = async () => [{ id: 'work', cli: 'codex', found: true }]
  const before = await scanHealth(acp, scan)
  assert.equal(connectionAction(before.agents[1]!), '尝试重连')
  assert.equal(agentRows([], before.agents, true, '—').find((r) => r.id === 'acp-work')?.version, '—')
  const after = await scanHealth(acp, scan, 'work')
  assert.deepEqual(calls, [{ recheck: false }, { recheck: false }, { recheck: true, agentId: 'work' }])
  assert.deepEqual(
    after.agents.map((a) => a.id),
    ['pi', 'work'],
  )
  assert.equal(after.connected, true)
  assert.equal(after.agents[1]?.probe.agentInfo?.version, '2')
})

test('retry decisions respect login, compatibility, in-flight checks and failures', async () => {
  const agent: Health = {
    id: 'a',
    name: 'A',
    state: 'saved-unverified',
    executable: true,
    version: null,
    probe: {},
  }
  assert.equal(connectionAction(agent), '尝试连接')
  assert.equal(connectionAction({ ...agent, state: 'auth-required' }), '登录后重试')
  for (const blocked of [
    { checking: true },
    { executable: false },
    { unavailableReason: 'agent-retired' },
    { state: 'incompatible' },
  ] as const)
    assert.equal(connectionAction({ ...agent, ...blocked }), undefined)
  const result = await scanHealth(
    {
      async health(request) {
        if (request.recheck) throw new Error('Disconnected')
        return { ok: true, value: { providers: [agent] } }
      },
    },
    async () => [],
    'a',
  )
  assert.equal(result.agents[0]?.state, 'saved-unverified')
  assert.match(result.note!, /无法完成/)
})
