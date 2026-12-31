import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chineseEffortName } from '../src/client/effort-labels.ts'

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
