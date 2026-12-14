import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agentRows, kernelName, routeFor } from '../src/client/kernels.ts'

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
