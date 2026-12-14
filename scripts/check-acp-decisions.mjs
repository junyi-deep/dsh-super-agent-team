// Exercise the installed adapter with synthetic requests, without launching an Agent.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const root = process.argv[2]
if (!root) throw Error('Pass the path to the installed @zaimokuza/dsh-acp-adapter')
const policy = (name) => import(pathToFileURL(resolve(root, 'lib/domain/policy', name + '.js')))
const { createAcpNativeElicitationHandler } = await policy('elicitation')
const { rejectPermissionOnce } = await policy('permissions')
async function ask(selected, custom, multi = false) {
  const choice = { type: 'string', enum: ['A', 'B'] }
  const params = {
    mode: 'form',
    message: 'Choose',
    requestedSchema: {
      type: 'object',
      properties: {
        choice: multi ? { type: 'array', items: choice } : choice,
        choice_custom: { type: 'string' },
      },
    },
  }
  const agent = {}
  return createAcpNativeElicitationHandler({
    getAgent: () => agent,
    pairedQuestion: 'claude',
    userQuestions: {
      ask: async ({ questions }) => {
        assert.equal(questions.length, 1)
        assert.equal(!!questions[0].multiSelect, multi)
        return { answers: [{ id: 'choice', selected, custom }] }
      },
    },
  })(params)
}
assert.deepEqual((await ask(['A'])).content?.choice, 'A')
assert.deepEqual((await ask(['A', 'B'], undefined, true)).content?.choice, ['A', 'B'])
assert.equal((await ask([], 'other')).content?.choice_custom, 'other')
assert.equal((await ask(['unknown'])).action, 'cancel')
const deny = (options) => rejectPermissionOnce({ toolCall: { toolCallId: 'test' }, options }).outcome
const allow = { kind: 'allow_once', optionId: 'yes', name: 'Yes' }
assert.deepEqual(deny([allow, { kind: 'reject_once', optionId: 'no', name: 'No' }]), {
  outcome: 'selected',
  optionId: 'no',
})
assert.equal(deny([allow]).outcome, 'cancelled')
console.log('ACP choices, custom answer, invalid selection, deny and cancel passed')
