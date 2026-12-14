import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentRows, kernelName, routeFor, modelChoices, providerOption } from '../src/client/kernels.ts'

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
