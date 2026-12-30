import assert from 'node:assert/strict'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolsService } from '@deepseek-ai/dsh-tools'
import { ToolStep, NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const { buildMcpBridge, teamMcpNames } = await import(
  new URL('../scripts/acp-mcp-bridge.mjs', import.meta.url).href
)
const claude = new URL('./dist/', import.meta.resolve('@agentclientprotocol/claude-agent-acp/package.json'))
const { mcpToolName } = await import(new URL('tool-calls/reporters/interaction.js', claude).href)
const { sdkMcpServers } = await import(new URL('mcp-servers.js', claude).href)
const labTool = 'mcp__lab__lab_generate_test_result'
const sampleTool = 'mcp__sample__sample_create_demo_record'
const testServer = 'dshteam_aabbccdd11223344'
const qualify = (server: string, name: string) => `mcp__${server}__${name}`
const definitions = (names: string[]) => new Map(names.map((name) => [name, { name }]))
const original = [labTool, sampleTool, 'super_team', 'a'.repeat(33), 'a'.repeat(34)]
const catalog = [
  ...original,
  ...Array.from({ length: 70 }, (_, i) => 'mcp__inventory__inventory_long_method_with_common_prefix_' + i),
]

test('Team MCP reserves the actual Claude prefix and respects 64/65 even on a resumed lease', () => {
  const source = definitions(catalog)
  const wire = teamMcpNames(testServer, source)
  const fresh = teamMcpNames('dshteam_0123456789abcdef', definitions(catalog.toReversed()))
  assert.equal(qualify(testServer, '').length, 31)
  assert.equal(qualify(testServer, labTool).length, 65)
  assert.equal(qualify(testServer, sampleTool).length, 69)
  assert.equal(wire.advertise('a'.repeat(33)), 'a'.repeat(33))
  assert.notEqual(wire.advertise('a'.repeat(34)), 'a'.repeat(34))
  assert.equal(wire.advertise('super_team'), 'super_team')
  for (const name of catalog) {
    const alias = wire.advertise(name)
    assert.equal(fresh.advertise(name), alias)
    assert.equal(wire.byName.get(alias), source.get(name))
    assert.equal(wire.byName.get(name), source.get(name))
    assert.match(qualify(testServer, alias), /^[A-Za-z0-9_-]{1,64}$/)
  }
})

test('generated aliases cannot shadow native tools even after client normalization', () => {
  const first = teamMcpNames(testServer, definitions([labTool])).advertise(labTool)
  for (const collision of [first, first.toUpperCase(), first.replace('_', '.')]) {
    const source = definitions([labTool, collision, 'A tool with spaces'])
    const wire = teamMcpNames(testServer, source)
    const next = wire.advertise(labTool)
    assert.notEqual(next, first)
    assert.equal(wire.byName.get(next), source.get(labTool))
    assert.equal(wire.byName.get(collision), source.get(collision))
    assert.equal(wire.byName.get(wire.advertise(collision)), source.get(collision))
    assert.match(wire.advertise('A tool with spaces'), /^[A-Za-z0-9_-]+$/)
    assert.equal(teamMcpNames(testServer, new Map([...source].reverse())).advertise(labTool), next)
  }
})

// Run the actual generated bridge and upstream MCP transport on loopback. A
// temporary sibling of the adapter resolves its actual dependencies and
// host peers without a Windows junction into pnpm's virtual store.
const root = dirname(fileURLToPath(import.meta.resolve('@zaimokuza/dsh-acp-adapter/package.json')))
const dest = await mkdtemp(join(dirname(root), '.sat-mcp-'))
after(() => rm(dest, { recursive: true, force: true }))
before(async () => {
  await writeFile(join(dest, 'package.json'), '{"type":"module"}')
  await cp(join(root, 'lib'), join(dest, 'lib'), {
    recursive: true,
    filter: (path) => !path.endsWith('.map') && !path.endsWith('.d.ts'),
  })
  await buildMcpBridge(root, dest)
})

async function fixture(t: TestContext, profile = 'claude', names = catalog) {
  const { createDshToolBridge } = await import(pathToFileURL(join(dest, 'lib/host/tools/bridge.js')).href)
  const agent = { id: 'sat-agent', session: {}, inbox: { nextStep: [], nextTurn: [] } }
  const calls: { name: string; arguments: string; id: string }[] = []
  const received: string[] = []
  const current = definitions(names)
  const services: Record<string, unknown> = {
    tools: {
      get: (name: string) => current.get(name),
      execute: ({ calls: [call] }: { calls: [(typeof calls)[number]] }) => {
        calls.push(call)
        const result = { content: [{ type: 'text', text: 'receipt: ' + call.name }] }
        return { results: [{ callId: call.id, result }], additionalContexts: [] }
      },
    },
    agents: {
      get: (id: string) => (id === agent.id ? agent : undefined),
      withInitiator: (_: unknown, invoke: () => unknown) => invoke(),
    },
  }
  const ctx = {
    get: (key: string) => services[key],
    inject: (_: unknown, start: (child: object) => void) => {
      start({ effect() {} })
      return { dispose() {} }
    },
    on: () => () => {},
  }
  const schemas = names.map((name) => ({
    name,
    description: 'fixture',
    parameters: { type: 'object', properties: { ok: { type: 'boolean' } } },
  }))
  const lease = await createDshToolBridge(
    ctx,
    agent.id,
    { mcpCapabilities: { http: true } },
    profile,
    schemas,
    undefined,
    undefined,
    undefined,
    () => [labTool],
  )
  const client = new Client({ name: 'sat-test', version: '1.0' })
  t.after(async () => {
    lease.endPrompt()
    await client.close()
    await lease.close()
  })
  lease.beginPrompt(new AbortController().signal, undefined, 1, undefined, undefined, () =>
    received.push('ok'),
  )
  const { name: server, url }: { name: string; url: string } = lease.servers[0]
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  const listed = (await client.listTools()).tools
  const alias = listed.find((tool) => tool.description?.includes(labTool))!.name
  return { lease, server, client, calls, received, listed, alias, current }
}

test('all 75 Team MCP entries in a 123-tool request route by exact alias and return original receipts', async (t) => {
  const { lease, server, client, calls, received, listed, alias, current } = await fixture(t)
  assert.match(server, /^dshteam_[a-f0-9]{16}$/)
  const { configs } = await sdkMcpServers(lease.servers)
  assert.deepEqual(Object.keys(configs), [server])
  assert.equal(listed.length, 75)
  const modelNames = [
    ...Array.from({ length: 48 }, (_, i) => 'other_' + i),
    ...listed.map((tool) => qualify(server, tool.name)),
  ]
  assert.equal(new Set(modelNames).size, 123)
  assert.equal(Math.max(...modelNames.map((name) => name.length)), 64)
  assert.ok(listed.some((tool) => tool.name === 'super_team'))
  assert.ok(!listed.some((tool) => tool.name === labTool || tool.name === sampleTool))
  for (const native of catalog) {
    const tool = listed.find(
      (tool) =>
        tool.name === native || tool.description?.startsWith('DSH tool ' + JSON.stringify(native) + '.'),
    )
    assert.ok(tool, 'missing from tools/list: ' + native)
    assert.deepEqual(tool.inputSchema.properties?.ok, { type: 'boolean' })
    const qualified = qualify(server, tool.name)
    assert.deepEqual(mcpToolName(qualified), { server, tool: tool.name })
    const toolCall = {
      name: qualified,
      toolCallId: 'call-' + native,
      _meta: { claudeCode: { toolName: qualified } },
    }
    const approval = { toolCall }
    assert.equal((await lease.inspectPermission(approval)).verifiedToolName, native)
    assert.equal(lease.validatePermissionDecision(approval), true)
    assert.equal(lease.presentTool(toolCall).name, native)
    const reply = await client.callTool({ name: tool.name, arguments: { ok: true } })
    assert.deepEqual(reply.content, [{ type: 'text', text: 'receipt: ' + native }])
    assert.equal(lease.presentTool({ toolCallId: toolCall.toolCallId, rawOutput: reply }).title, native)
    assert.equal(calls.at(-1)?.name, native)
    assert.equal(calls.at(-1)?.arguments, '{"ok":true}')
  }
  assert.deepEqual(
    received,
    catalog.map(() => 'ok'),
  )
  assert.deepEqual(
    calls.map((c) => c.name),
    catalog,
  )
  // A pre-upgrade peer may still know the original, unaliased tool name.
  assert.deepEqual((await client.callTool({ name: labTool })).content, [
    { type: 'text', text: 'receipt: ' + labTool },
  ])
  assert.equal(lease.presentTool({ toolCallId: 'legacy', name: qualify(server, labTool) }).name, labTool)
  const mixed = {
    name: qualify(server, alias),
    _meta: { claudeCode: { toolName: qualify(server, labTool) } },
  }
  assert.equal((await lease.inspectPermission({ toolCall: mixed })).reason, 'identity-unmatched')
  const stale = { toolCall: { name: qualify('dshteam_0000000000000000', alias) } }
  assert.equal((await lease.inspectPermission(stale)).reason, 'identity-unmatched')
  assert.equal((await client.callTool({ name: 'not_in_this_directory' })).isError, true)
  const request = { toolCall: { name: qualify(server, alias) } }
  await lease.inspectPermission(request)
  current.set(labTool, { name: labTool }) // replacement is not the originally authorized definition
  assert.equal(lease.validatePermissionDecision(request), false)
  assert.equal((await client.callTool({ name: alias })).isError, true)
  assert.equal((await client.callTool({ name: labTool })).isError, true)
  assert.ok(!(await client.listTools()).tools.some((tool) => tool.name === alias))
  assert.equal(calls.length, catalog.length + 1)
})

test('a native collision cannot steal calls or OpenCode grants from an aliased tool', async (t) => {
  const collision = teamMcpNames(testServer, definitions([labTool])).advertise(labTool)
  const { lease, client, calls, listed, alias } = await fixture(t, 'opencode', [collision, labTool])
  assert.notEqual(alias, collision)
  assert.deepEqual(new Set(listed.map((item) => item.name)), new Set([alias, collision]))
  assert.deepEqual(lease.openCodeProjectToolNames(), [alias])
  for (const name of [collision, alias, labTool]) await client.callTool({ name })
  assert.deepEqual(
    calls.map((call) => call.name),
    [collision, labTool, labTool],
  )
})

test('Codex approvals match the wire name while presenting the native name', async (t) => {
  const { lease, server, alias } = await fixture(t, 'codex', [labTool])
  const toolCall = {
    toolCallId: 'id',
    name: qualify(server, alias),
    _meta: { is_mcp_tool_call: true },
    rawInput: { server, tool: alias, arguments: {} },
  }
  assert.equal((await lease.inspectPermission({ toolCall })).verifiedToolName, labTool)
  const request = {
    toolCallId: 'id',
    mode: 'form',
    _meta: { codex_approval_kind: 'mcp_tool_call' },
    message: `Allow the ${server} MCP server to run tool "${alias}"?`,
  }
  assert.equal(lease.elicitationToolName(request, toolCall), labTool)
  const legacyCall = {
    ...toolCall,
    name: qualify(server, labTool),
    rawInput: { ...toolCall.rawInput, tool: labTool },
  }
  const legacyRequest = { ...request, message: `Allow the ${server} MCP server to run tool "${labTool}"?` }
  assert.equal(lease.elicitationToolName(legacyRequest, legacyCall), labTool)
  assert.equal(lease.elicitationToolName(legacyRequest, toolCall), undefined)
  assert.equal(lease.elicitationToolName(request, legacyCall), undefined)
  assert.equal(lease.elicitationToolName({ ...request, message: 'different question' }, toolCall), undefined)
})

// A DSH registration can exist for one Agent only. Exercise the actual registry,
// step capture, approval fence and execution pipeline across a grant change.
test('Claude MCP follows session grants and does not replay revoked knowledge results', async (t) => {
  const { createDshToolBridge, createDshToolBridgeKey } = await import(
    pathToFileURL(join(dest, 'lib/host/tools/bridge.js')).href
  )
  const ctx = new Context()
  const agent = {
    id: 'owner',
    session: { header: {} },
    inbox: { nextStep: [], nextTurn: [] },
  } as unknown as Agent
  ctx.provide('systemPrompt', { tools() {} } as never)
  ctx.provide('agents', {
    get: (id: string) => (id === agent.id ? agent : undefined),
    withInitiator: (_: unknown, invoke: () => unknown) => invoke(),
  } as never)
  const service = ctx.plugin(ToolsService)
  await service
  ctx.tools.setRoot(new NativeToolRegistry())
  const calls: string[] = []
  const makeTool = (name: string) =>
    defineTool({
      name,
      description: name,
      parameters: { query: { type: 'string' }, pageId: { type: 'string' } },
      host: 'independent',
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute(args, exec) {
        assert.equal(exec.agent, agent)
        calls.push(name)
        if (name === 'knowledge_search' && args.query === 'topic') return 'page7'
        if (name === 'knowledge_read' && args.pageId === 'page7') return 'session-only evidence'
        return 'ok'
      },
    })
  const attach = () => {
    const entries = ['knowledge_search', 'knowledge_read'].map(makeTool)
    return ctx.tools.include({
      get: (name, scope) => (scope === agent ? entries.find((entry) => entry.name === name) : undefined),
      getAll: (scope) => (scope === agent ? entries : []),
    })
  }
  ctx.tools.register(makeTool('other'))
  const next = () => ({ toolStep: ToolStep.capture(ctx.tools, agent), isActive: () => true })
  let step = next()
  const admission = (scope: unknown) => (scope === agent ? step : undefined)
  const key = createDshToolBridgeKey(admission)
  const schemas = () =>
    step.toolStep.declarations.map(({ name, parameters, description }) => ({ name, parameters, description }))
  const currentKey = () => key(ctx, agent.id, schemas())
  const prior = currentKey()
  const revoke = attach()
  assert.equal(currentKey(), prior)
  assert.deepEqual(
    ctx.tools.getAll({} as Agent).map((tool) => tool.name),
    ['other'],
  )
  step = next()
  const granted = currentKey()
  assert.notEqual(granted, prior)
  const lease = await createDshToolBridge(
    ctx,
    agent.id,
    { mcpCapabilities: { http: true } },
    'claude',
    schemas(),
    admission,
  )
  const client = new Client({ name: 'sat-knowledge', version: '1.0' })
  t.after(async () => {
    lease.endPrompt()
    await client.close()
    await lease.close()
    await service.dispose()
  })
  lease.beginPrompt(new AbortController().signal)
  const { name: server, url } = lease.servers[0]
  const { configs } = await sdkMcpServers(lease.servers)
  assert.deepEqual(Object.keys(configs), [server])
  await client.connect(new StreamableHTTPClientTransport(new URL(url)))
  const list = async () => (await client.listTools()).tools.map((tool) => tool.name)
  assert.deepEqual(await list(), ['knowledge_read', 'knowledge_search', 'other'])
  const search = await client.callTool({ name: 'knowledge_search', arguments: { query: 'topic' } })
  assert.deepEqual(search.content, [{ type: 'text', text: 'page7' }])
  const read = () => client.callTool({ name: 'knowledge_read', arguments: { pageId: 'page7' } })
  assert.deepEqual((await read()).content, [{ type: 'text', text: 'session-only evidence' }])
  const request = { toolCall: { name: qualify(server, 'knowledge_read') } }
  assert.equal((await lease.inspectPermission(request)).verifiedToolName, 'knowledge_read')
  assert.equal(lease.validatePermissionDecision(request), true)
  // Remove the grant after DSH computes the result, before MCP can send it.
  ctx.on('tools/result', (exec) => {
    if (exec.name === 'knowledge_read') revoke()
  })
  const stale = await read()
  assert.equal(stale.isError, true)
  assert.match(JSON.stringify(stale), /Result withheld/)
  assert.doesNotMatch(JSON.stringify(stale), /session-only evidence/)
  assert.equal(lease.validatePermissionDecision(request), false)
  assert.equal(lease.needsRefresh(), true)
  assert.deepEqual(await list(), ['other'])
  assert.equal((await read()).isError, true)
  assert.equal((await client.callTool({ name: 'knowledge_search' })).isError, true)
  assert.deepEqual((await client.callTool({ name: 'other' })).content, [{ type: 'text', text: 'ok' }])
  step = next()
  assert.equal(currentKey(), prior)
  const removeRegrant = attach()
  step = next()
  assert.notEqual(currentKey(), granted)
  assert.equal((await read()).isError, true)
  assert.deepEqual(calls, ['knowledge_search', 'knowledge_read', 'knowledge_read', 'other'])
  removeRegrant()
})
