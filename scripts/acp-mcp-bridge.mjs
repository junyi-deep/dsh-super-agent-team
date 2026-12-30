// Only the MCP boundary uses aliases. DSH still authorizes, executes, revokes
// and records the original definition object. Never shorten the connection nonce.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Emitted in bridge.js, which already imports createHash.
export function teamMcpNames(serverName, definitions) {
  // Claude Code qualifies even tools whose DSH names already start with mcp__.
  const budget = 64 - `mcp__${serverName}__`.length
  if (budget < 18) throw Error('ACP MCP server name exceeds the tool name budget')
  const aliases = new Map()
  // Accept exact legacy names, but never add a second entry to tools/list.
  const byName = new Map(definitions)
  // Reserve all native names first, including normalizations used by OpenCode
  // on Windows. A collision must never redirect an old call or project grant.
  const reserved = new Set(
    [...definitions.keys()].map((name) => name.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase()),
  )
  for (const name of [...definitions.keys()].sort()) {
    if (name.length <= budget && /^[a-zA-Z0-9_-]+$/.test(name)) continue
    const stem = name
      .replace(/^mcp__([a-zA-Z0-9-]+)__\1_/, '$1_')
      .replace(/^mcp__/, '')
      .replace(/[^a-zA-Z0-9-]+/g, '_')
      .slice(0, budget - 17)
    let alias
    for (let attempt = 0; ; attempt++) {
      const hash = createHash('sha256')
        .update(JSON.stringify([name, attempt]))
        .digest('hex')
      alias = `${stem}_${hash.slice(0, 16)}`
      if (!reserved.has(alias.toLowerCase())) break
    }
    reserved.add(alias.toLowerCase())
    aliases.set(name, alias)
    byName.set(alias, definitions.get(name))
  }
  return {
    byName,
    advertise: (name) => aliases.get(name) ?? name,
    // Keep the original searchable when tool discovery is deferred. Only
    // advertise names in this lease, never another session's qualified name.
    describe: (name, description) =>
      aliases.has(name) ? `DSH tool ${JSON.stringify(name)}. ${description ?? ''}` : description,
  }
}

export async function buildMcpBridge(root, dest) {
  const folder = 'lib/host/tools'
  await mkdir(join(dest, folder), { recursive: true })
  async function patch(file, changes, preamble = '') {
    let text = (await readFile(join(root, folder, file), 'utf8')).replaceAll('\r\n', '\n')
    for (const [anchor, replacement] of changes) {
      assert.equal(text.split(anchor).length, 2, 'Unexpected ACP MCP binding: ' + anchor)
      text = text.replace(anchor, replacement)
    }
    await writeFile(join(dest, folder, file), preamble + text)
  }
  await patch(
    'bridge.js',
    [
      [
        "const scopedInstructions = bridgeInstructions(definitions, bridge.preferred.has('read'))",
        'const wire = teamMcpNames(serverName, definitions);\n    $&',
      ],
      [
        'bridgeToolIdentity(wireProfile, serverName, definitions, directory)',
        'bridgeToolIdentity(wireProfile, serverName, wire.byName, directory)',
      ],
      [
        'name,\n                description: visible.get(name).description,',
        'name: wire.advertise(name),\n                description: wire.describe(name, visible.get(name).description),',
      ],
      [
        'const requestId = context.mcpReq.id;',
        '$&\n            const requestedTool = wire.byName.get(request.params.name);',
      ],
      ['const definition = definitions.get(request.params.name);', 'const definition = requestedTool;'],
      ['callsByTool.get(request.params.name)', 'callsByTool.get(requestedTool?.name)'],
      [
        // DSH can finish a call after its scoped registration is withdrawn.
        // Let the host settle, then fence the result at the last MCP handoff.
        'return await call;',
        `const reply = await call;
                if (!directory.isLive(false) || !directory.isDefinitionLive(requestedTool, false))
                    throw new Error('DSH tool access changed. Result withheld. The operation may have completed; do not retry automatically.');
                return reply;`,
      ],
      ['definitions.get(identity.tool)', 'wire.byName.get(identity.tool)'],
      ['tool !== undefined && definitions.has(tool) ? tool : undefined', 'wire.byName.get(tool)?.name'],
      [
        '[...projectGrants].filter((name) => directory.isDefinitionLive(definitions.get(name), false))',
        '$&.map(wire.advertise)',
      ],
      [
        // elicitationTarget has already verified rawInput. Match the exact
        // question before mapping either spelling back to the DSH definition.
        'return request.message === `Allow the ${serverName} MCP server to run tool "${definition.name}"?`',
        'return request.message === `Allow the ${serverName} MCP server to run tool "${toolCall.rawInput.tool}"?`',
      ],
    ],
    teamMcpNames.toString() + '\n',
  )
  // Match all wire evidence before translating to a host identity. In
  // particular, conflicting names must not become equivalent via the alias.
  await patch(
    'bridge-tool-identity.js',
    ['codeBuddy', 'codex'].map((agent) => [
      `${agent}ConflictsWithTool(call, serverName, definition.name)`,
      `${agent}ConflictsWithTool(call, serverName, identity.tool)`,
    ]),
  )
}
