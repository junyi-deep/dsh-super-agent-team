import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanReport } from '../src/host/session-utils.ts'
import { deliveryText } from '../src/host/runtime.ts'

test('Team reports redact authentication fields before delivery', () => {
  assert.equal(cleanReport('Bearer abcdefghijklmnop'), 'Bearer [redacted]')
})
test('Pi startup and Claude status notices do not become cross-workspace task results', () => {
  const v = (text: string) => ({ type: 'text', text })
  assert.equal(
    deliveryText([
      v('pi v1.10.0\n---\n\n## Skills\n- /private/user/paths'),
      { type: 'reasoning', text: 'hidden' },
      v('answer'),
    ]),
    'answer',
  )
  assert.equal(
    deliveryText([v("> **Warning:** Auto mode's built-in safety check ..."), v('a'), v('b')]),
    'a\nb',
  )
  assert.equal(deliveryText([v('pi version information')]), 'pi version information')
  assert.equal(
    deliveryText([
      v('pi v1.10.0\n---\n\n## Context\n- /private/AGENTS.md\n\n## Skills\n- /private/paths\nOK'),
    ]),
    'OK',
  )
})
