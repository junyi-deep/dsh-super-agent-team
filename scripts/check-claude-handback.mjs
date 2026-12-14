// Run against an installed 0.3.0-rc.1.5 adapter, without launching a model.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const root = process.argv[2]
if (!root) throw Error('Pass the path to the installed @zaimokuza/dsh-acp-adapter')
const { ExternalDelegationNormalizer } = await import(
  pathToFileURL(resolve(root, 'lib/domain/subagent/external-delegation.js'))
)
const adapter = new ExternalDelegationNormalizer('claude')
const send = (sessionId, update) => adapter.acceptNotification({ sessionId, update }, Date.now())
const begin = (subagentSessionId) =>
  send('root', { sessionUpdate: 'subagent_spawned', task: 'test', subagentSessionId })
const end = (subagentSessionId) =>
  send('root', { sessionUpdate: 'subagent_state_update', subagentSessionId, state: 'completed' }).result.text
const write = (id, text, messageId, stream = false) =>
  send(id, {
    sessionUpdate: 'agent_message_chunk',
    messageId,
    content: { type: 'text', text },
    ...(stream && { _meta: { claudeCode: {} } }),
  })
for (const handback of ['tool_1', 'toolu_1', 'launch:handback']) {
  begin('a')
  begin('b')
  write('a', 'A', 'msg_1', true)
  write('a', 'A', 'msg_1', true)
  write('b', 'AA', handback)
  write('a', 'AA', handback)
  assert.equal(end('a'), 'AA')
  assert.equal(end('b'), 'AA')
}
for (const [id, body, expected] of [
  ['msg_3', 'A', 'AA'],
  ['tool_9', 'B', 'AB'],
  ['tool_9', ' A', 'A A'],
]) {
  begin('a')
  write('a', 'A', 'msg_1', true)
  write('a', body, id)
  assert.equal(end('a'), expected)
}
begin('a')
write('a', 'A', 'msg_1')
write('a', 'A', 'tool_9')
assert.equal(end('a'), 'AA')
begin('a')
write('a', 'A'.repeat(4001), 'msg_4', true)
write('a', 'A', 'tool_9')
assert.match(end('a'), /omitted/)
console.log('Claude child replay, isolation, streaming and preview checks passed')
