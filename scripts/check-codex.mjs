import { launchAgent } from '../lib/host/acp-defaults.js'
import { createServer } from 'node:http'
// Exercise native Codex identity across two independent adapter processes.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const cwd = await mkdtemp(join(tmpdir(), 'sat-codex-'))
const home = await mkdtemp(join(tmpdir(), 'sat-home-'))
let requests = 0
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url.startsWith('/v1/responses')) {
    res.writeHead(404).end()
    return
  }
  for await (const chunk of req) {
  }
  requests++
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const response = {
    id: 'resp_' + randomUUID(),
    object: 'response',
    model: 'gpt-5.4',
    created_at: Math.floor(Date.now() / 1000),
  }
  const item = {
    type: 'message',
    role: 'assistant',
    id: 'msg_' + randomUUID(),
    status: 'completed',
    content: [{ type: 'output_text', text: 'ack', annotations: [] }],
  }
  let sequence = 0
  const emit = (type, value) =>
    res.write(
      'event: ' + type + '\ndata: ' + JSON.stringify({ type, sequence_number: sequence++, ...value }) + '\n\n',
    )
  emit('response.created', { response: { ...response, status: 'in_progress', output: [] } })
  emit('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } })
  emit('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: 'ack' })
  emit('response.output_item.done', { output_index: 0, item })
  emit('response.completed', {
    response: {
      ...response,
      status: 'completed',
      output: [item],
      usage: { input_tokens: 20, output_tokens: 1, total_tokens: 21 },
    },
  })
  res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1'
await writeFile(
  join(home, 'config.toml'),
  `model="gpt-5.4"
model_provider="localtest"
[model_providers.localtest]
name="local test"
base_url="${endpoint}"
wire_api="responses"
[projects."${cwd}"]
trust_level="trusted"
`,
)
const env = {
  PATH: process.env.PATH,
  HOME: home,
  CODEX_HOME: home,
  OPENAI_API_KEY: 'local-test-only',
  OPENAI_BASE_URL: endpoint,
  CODEX_ACP_PROMPT_SUGGESTIONS: 'false',
}

const seen = new Map()
const opts = { cwd, mcpServers: [] }
async function connect(run) {
  const agent = launchAgent({ command: 'codex-acp', args: [], env })
  const p = spawn(agent.command, agent.args, { cwd, env: agent.env, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: p.stdout })
  let id = 0,
    done
  const fail = () => done?.(null)
  p.on('error', fail)
  p.on('exit', fail)
  p.stdin.on('error', fail)
  lines.on('line', (line) => {
    try {
      const item = JSON.parse(line)
      if (item.method === 'session/update' && item.params.update.sessionUpdate === 'user_message_chunk') {
        const { sessionId, update } = item.params
        seen.set(sessionId, (seen.get(sessionId) ?? '') + update.content.text)
      }
      if (item.id === id && !item.method) done?.(item.result ?? null)
    } catch {}
  })
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Timeout ' + method)), 30000)
      done = (value) => {
        clearTimeout(timer)
        resolve(value)
      }
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    })
  try {
    assert.ok(
      (await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} }))?.agentCapabilities?.loadSession,
    )
    return await run(rpc)
  } finally {
    lines.close()
    p.stdin.end()
    p.kill()
  }
}
try {
  const ids = await connect(async (rpc) => {
    const ids = []
    for (const label of ['one', 'two']) {
      const sessionId = (await rpc('session/new', opts))?.sessionId
      assert.ok(sessionId)
      const result = await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: label }] })
      assert.equal(result?.stopReason, 'end_turn')
      ids.push(sessionId)
    }
    assert.ok(requests >= 2)
    return ids
  })
  assert.ok(ids.every(Boolean) && ids[0] !== ids[1])
  console.log('Distinct session IDs in one directory')
  await connect(async (rpc) => {
    for (const [i, sessionId] of ids.reverse().entries()) {
      seen.clear()
      assert.ok(await rpc('session/load', { ...opts, sessionId }), 'Exact session failed to load')
      assert.equal(seen.get(sessionId), i === 0 ? 'two' : 'one')
    }
    console.log('Reverse-order reconnect passed')
    assert.equal(await rpc('session/load', { ...opts, sessionId: randomUUID() }), null, 'Unexpected fallback')
    console.log('Unknown ID rejected')
  })
} finally {
  server.close()
  server.closeAllConnections()
  await rm(home, { recursive: true, force: true, maxRetries: 4 })
  await rm(cwd, { recursive: true, force: true })
}
