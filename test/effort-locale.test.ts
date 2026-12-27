import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { chineseEffortName, effortLabels, managedCaption } from '../src/client/effort-labels.ts'
import { acpWarningRows } from '../src/client/model-warnings.ts'

test('the native model menu hides only matching ACP failures, even with identical provider captions', () => {
  const failure = { id: 'acp-custom', name: 'Local', message: 'offline' }
  const failures = [failure, { ...failure, id: 'native' }]
  const warning = (previousElementSibling?: Element) =>
    ({
      tagName: 'DIV',
      childElementCount: 2,
      firstElementChild: { tagName: 'SPAN', textContent: 'Local: offline' },
      lastElementChild: { tagName: 'BUTTON' },
      previousElementSibling,
    }) as unknown as Element
  const acp = warning()
  const native = warning(acp)
  const menu = { querySelector: () => ({ previousElementSibling: native }) } as unknown as Element
  const t = (key: string, args?: Record<string, unknown>) => {
    assert.equal(key, 'warning.groupLoad')
    return args?.name + ': ' + args?.message
  }
  assert.deepEqual(acpWarningRows(menu, failures, t), [acp])
  assert.deepEqual(acpWarningRows(menu, [], t), [])
  assert.deepEqual(acpWarningRows(menu, [{ ...failure, message: 'changed' }], t), [])
})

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

test('only a connected managed model can replace the native choose-model prompt', () => {
  const ready = { ...state, current: { provider: 'acp-codex', model: 'dsh-acp:current-config' } }
  assert.equal(managedCaption(ready), '跟随内核')
  assert.equal(
    managedCaption({ ...ready, current: { ...ready.current, model: 'dsh-acp:agent-managed' } }),
    '内核管理',
  )
  assert.equal(managedCaption({ ...ready, groups: [] }), undefined)
  assert.equal(managedCaption({ ...ready, status: 'loading' }), undefined)
  assert.equal(
    managedCaption({ ...ready, failures: [{ id: 'acp-codex', name: 'Codex', message: 'offline' }] }),
    undefined,
  )
  assert.equal(managedCaption({ ...ready, current: { ...ready.current, provider: 'native' } }), undefined)
  assert.equal(managedCaption(state), undefined)
})
