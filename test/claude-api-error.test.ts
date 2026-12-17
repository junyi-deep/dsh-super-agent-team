import assert from 'node:assert/strict'
import test from 'node:test'
const { clarifyClaudeError } = await import(new URL('../scripts/claude-api-error.mjs', import.meta.url).href)

const fallback =
  'Request too large (max 32MB). Accumulated images and attachments in the conversation pushed the request over the limit. Remove older images or compact the conversation.'
const result = (text: string) => ({ type: 'result', is_error: true, result: text })
const assistant = (text: string) => ({
  type: 'assistant',
  error: 'invalid_request',
  message: { content: [{ type: 'text', text }] },
})

test('Claude attachment fallback on an API error is inconclusive, including the terminal result', () => {
  const frame = assistant(fallback)
  const text = clarifyClaudeError(frame).message.content[0].text
  assert.match(text, /413.*未返回具体原因.*MCP.*64/)
  assert.equal(clarifyClaudeError(result(fallback)).result, text)
  assert.equal(frame.message.content[0]?.text, fallback)
})
test('keep upstream 413 reasons, explicit body limits and normal content intact', () => {
  for (const text of [
    'HTTP 413: tool identifier too long (limit 64)',
    'HTTP 413 Payload Too Large, received 34779100 bytes, max 33554432',
    fallback + ' Details: Tool identifier length over limit, maximum is 64',
  ]) {
    for (const frame of [assistant(text), result(text)]) assert.equal(clarifyClaudeError(frame), frame)
  }
  for (const frame of [
    { ...assistant(fallback), error: undefined },
    { ...result(fallback), is_error: false },
  ])
    assert.equal(clarifyClaudeError(frame), frame)
})
