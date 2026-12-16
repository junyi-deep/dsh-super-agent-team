import assert from 'node:assert/strict'
import { test } from 'node:test'

const { DeferredWorkflows, allowNextWorkflow } = await import(
  new URL('../scripts/acp-workflows.mjs', import.meta.url).href
)

function fixture(initial: boolean | string = 'off') {
  const session = { identity: {}, facts: { turnOpen: true, openSteps: [{ turn: 7 }] } }
  const option = {
    id: 'ultracode',
    name: 'Ultracode',
    type: typeof initial === 'boolean' ? 'boolean' : 'select',
    currentValue: initial,
    options: [{ value: 'off' }, { value: 'on' }],
  }
  const calls: (string | boolean)[] = []
  const runtime = {
    acpSessionId: 'claude-1',
    configOptions: [option],
    async setConfigOption(id: string, value: boolean | string) {
      assert.equal(id, 'ultracode')
      calls.push(value)
      option.currentValue = value
    },
  }
  const queue = new DeferredWorkflows()
  const view = () => queue.snapshot(session, runtime, { freshness: 'live', configOptions: [option] })
  return { session, runtime, option, calls, queue, view }
}

test('schedule only changes the label until the next admitted turn, then writes exactly once', async () => {
  for (const initial of [false, 'off']) {
    const { session, runtime, queue, calls, view } = fixture(initial)
    const value = initial === false ? true : 'on'
    queue.schedule(session, runtime, value)
    assert.match(view().configOptions[0].name, /Next: On/)
    assert.equal(view().configOptions[0].currentValue, initial)
    for (const turn of [undefined, 6, 7, 7]) await queue.apply(session, runtime, turn)
    assert.deepEqual(calls, [])
    await queue.apply(session, runtime, 8)
    await queue.apply(session, runtime, 9)
    assert.deepEqual(calls, [value])
    assert.equal(view().configOptions[0].currentValue, value)
    assert.equal(view().configOptions[0].name, 'Ultracode')
  }
})

test('cancel, owner isolation, rebinding and unconfirmed settings never replay into later requests', async () => {
  const { session, runtime, queue, calls, view } = fixture()
  assert.throws(() => queue.schedule(session, runtime, true))
  queue.schedule(session, runtime, 'on')
  queue.schedule(session, runtime, 'off')
  await queue.apply(session, runtime, 8)
  assert.equal(view().configOptions[0].name, 'Ultracode')
  queue.schedule(session, runtime, 'on')
  await queue.apply({ ...session, identity: {} }, runtime, 8)
  await queue.apply(session, { ...runtime, acpSessionId: 'other' }, 8)
  await queue.apply(session, runtime, 9)
  assert.deepEqual(calls, [])
  queue.schedule(session, runtime, 'on')
  const ignored = { ...runtime, setConfigOption: async () => {} }
  await assert.rejects(queue.apply(session, ignored, 8), /未确认/)
  await queue.apply(session, runtime, 9)
  assert.deepEqual(calls, [])
})

test('a newer intent survives the previous turn setting being acknowledged', async () => {
  const { session, runtime, queue, option, calls } = fixture()
  queue.schedule(session, runtime, 'on')
  session.facts.openSteps = [{ turn: 8 }]
  await queue.apply(
    session,
    {
      ...runtime,
      async setConfigOption() {
        queue.schedule(session, runtime, 'off')
        option.currentValue = 'on'
      },
    },
    8,
  )
  await queue.apply(session, runtime, 8)
  assert.equal(option.currentValue, 'on')
  await queue.apply(session, runtime, 9)
  assert.deepEqual(calls, ['off'])
})

test('only the native live Claude workflow menu is enabled while busy with write access', () => {
  const groups = ['mode', 'config:fast', 'config:ultracode'].map((id) => ({
    id,
    choices: [{ disabled: true }],
  }))
  const snapshot = { profileId: 'claude', freshness: 'live' }
  for (const change of [{ freshness: 'stale' }, { profileId: 'other' }, { preselection: true }])
    assert.equal(allowNextWorkflow(groups, { ...snapshot, ...change }, true, true), false)
  assert.equal(allowNextWorkflow(groups, snapshot, true, false), false)
  assert.equal(allowNextWorkflow(groups, snapshot, false, true), false)
  assert.equal(allowNextWorkflow(groups, snapshot, true, true), true)
  assert.deepEqual(
    groups.map((g) => g.choices[0]?.disabled),
    [true, true, false],
  )
})
