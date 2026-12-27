import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BridgeResources } from '../src/host/bridge-resources.ts'
import { sessionRequest, sessionResources } from '../src/shared/bridge-session.ts'
const { claudeResources, codexResources } = await import(
  new URL('../scripts/acp-resources.mjs', import.meta.url).href
)

test('only resource labels leave the native adapters, never launch settings or hook commands', () => {
  const original = {
    agents: ['Explore', 'qa'],
    skills: ['work'],
    mcp_servers: [{ name: 'git', status: 'connected', env: { irrelevant: 'private' } }],
    tools: ['private'],
  }
  assert.deepEqual(claudeResources(original), {
    agents: ['Explore', 'qa'],
    skills: ['work'],
    mcp: [{ name: 'git', status: 'connected' }],
  })
  assert.deepEqual(claudeResources({ subtype: 'hook_started', hook_event: 'Stop', hook_name: 'private' }), {
    hookEvent: 'Stop',
  })
  assert.deepEqual(
    codexResources('servers', [{ name: 'git', runtimeStatus: 'ready', tools: { private: {} } }]),
    { mcp: [{ name: 'git', status: 'ready' }] },
  )
  assert.deepEqual(
    codexResources('hooks', { data: [{ hooks: [{ eventName: 'PreToolUse', command: 'private' }] }] }),
    { hooks: ['PreToolUse'] },
  )
  assert.deepEqual(
    codexResources('agents', { config: { agents: { max_depth: 5, editor: { description: 'private' } } } }),
    { agents: ['editor'] },
  )
})

test('live resources are bounded, isolated by provider, and discarded when their runtime is retired', () => {
  const catalog = new BridgeResources(),
    rt = {},
    sid = 'alpha',
    provider = 'acp-codex'
  let current = true
  const observe = (data: unknown) =>
    catalog.observe(sid, provider, rt, () => current, { _meta: { 'dsh/resources': data } })
  observe({
    hooks: ['Write', 'Write', 'https://invalid', 'line\nbreak'],
    mcp: [{ name: 'git', status: 'private', path: '/secret' }, null],
    env: 'private',
  })
  catalog.observe(sid, provider, rt, () => current, {
    sessionUpdate: 'available_commands_update',
    availableCommands: [{ name: '$qa' }, { name: 'help' }],
  })
  observe({ hookEvent: 'Stop' })
  assert.deepEqual(sessionResources.parse(catalog.read(sid, provider)), {
    skills: ['qa'],
    mcp: [{ name: 'git', status: 'unknown' }],
    hooks: ['Write'],
    observed: ['Stop'],
  })
  assert.deepEqual(catalog.read('other', provider), {})
  assert.deepEqual(catalog.read(sid, 'acp-claude'), {})
  current = false
  assert.deepEqual(catalog.read(sid, provider), {})
  current = true
  assert.deepEqual(catalog.read(sid, provider), {})
  observe({ agents: ['first'] })
  catalog.observe(sid, provider, {}, () => true, { _meta: { 'dsh/resources': { agents: ['second'] } } })
  assert.deepEqual(catalog.read(sid, provider), { agents: ['second'] })
  assert.equal(
    sessionRequest.safeParse({ sid, provider, action: 'cancel', child: 'x', path: '/secret' }).success,
    false,
  )
})
