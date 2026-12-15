import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { chineseEffortName, effortLabels } from '../src/client/effort-labels.ts'

const efforts = [
  { id: 'none', name: 'None' },
  { id: 'low', name: 'Low' },
  { id: 'high', name: 'High' },
  { id: 'xhigh', name: 'Extra High' },
  { id: 'max', name: 'Max' },
  { id: 'product', name: 'High' },
]
const state: ModelDirectoryState = {
  current: { provider: 'acp-codex', model: 'opaque' },
  groups: [
    { id: 'other', name: 'Other', models: [{ id: 'opaque', name: 'Default' }] },
    { id: 'acp-codex', name: 'Codex', models: [{ id: 'opaque', name: 'High', reasoning: { efforts } }] },
  ],
  routable: true,
  failures: [],
  status: 'ready',
  pending: null,
  error: null,
}

test('localizes advertised levels and the DSH fallback without changing model names or selection ids', () => {
  const before = structuredClone(state)
  const labels = effortLabels(state)!
  assert.equal(labels.zh, '默认')
  assert.deepEqual(
    labels.choices.map((e) => e.zh),
    ['默认', '无', '低', '高', '极高', '最高', 'High'],
  )
  assert.deepEqual(state, before)
  const result = (reasoningEffort: string) =>
    effortLabels({ ...state, current: { ...state.current!, reasoningEffort } })?.zh
  assert.equal(result('high'), '高')
  assert.equal(result('product'), 'High')
  assert.equal(result('unknown'), 'unknown')
  assert.equal(effortLabels({ ...state, current: null }), undefined)
  assert.equal(effortLabels({ ...state, groups: [] }), undefined)
})

test('provider defaults and DeepSeek off filtering follow the native menu', () => {
  const model = (provider: string, defaultEffort: string) => {
    const reasoning = { defaultEffort, efforts: [{ id: 'off', name: 'Off' }, ...efforts] }
    return effortLabels({
      ...state,
      current: { provider, model: 'opaque' },
      groups: [{ id: provider, name: 'Provider', models: [{ id: 'opaque', name: 'High', reasoning }] }],
    })!
  }
  assert.equal(model('deepseek-account', 'high').zh, '高')
  assert.equal(model('deepseek-account', 'high').choices[0]?.name, 'None')
  assert.equal(model('deepseek-official', 'off').choices[0]?.zh, '关闭')
  assert.equal(model('acp-pi', 'low').choices[0]?.zh, '关闭')
})

test('Pi labels, mixed spelling and custom captions remain distinct', () => {
  assert.equal(chineseEffortName('ultra', 'Ultra'), '超强')
  assert.equal(chineseEffortName('persistent', 'Persistent'), '持续推理')
  assert.equal(chineseEffortName('custom', 'Persistent'), 'Persistent')
  assert.equal(chineseEffortName('xhigh', 'X High'), '极高')
  assert.equal(chineseEffortName('medium', 'Thinking: medium'), '中')
  assert.equal(chineseEffortName('minimal', 'Minimal'), '极低')
  assert.equal(chineseEffortName('none', 'No trace'), 'No trace')
  assert.equal(chineseEffortName('company/high', 'High'), 'High')
  assert.equal(chineseEffortName('default', 'Default'), '默认')
})
