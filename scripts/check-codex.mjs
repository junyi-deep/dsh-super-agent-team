import { launchAgent } from '../lib/host/acp-defaults.js'
import { createServer } from 'node:http'
// Use the installed Codex CLI with synthetic sessions, an isolated CODEX_HOME,
// and a loopback-only model. Every connection starts its own Codex app-server.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const cwd = await mkdtemp(join(tmpdir(), 'sat-codex-'))
const home = await mkdtemp(join(tmpdir(), 'sat-home-'))
const requests = []
const turns = new Set(['one', 'two', 'continue-one', 'continue-two'])
const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url.startsWith('/v1/responses')) {
    res.writeHead(404).end()
    return
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  // Codex also asks a model to name a new chat. Only count direct user
  // prompts, never title-generation instructions containing a quoted label.
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const latest = body.input.findLast((item) => item.role === 'user')
  const turn = latest?.content?.find((item) => turns.has(item.text))?.text
  if (turn) requests.push(turn)
  const answer = turn ? 'ack-' + turn : 'ack'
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
    content: [{ type: 'output_text', text: answer, annotations: [] }],
  }
  let sequence = 0
  const emit = (type, value) =>
    res.write(
      'event: ' +
        type +
        '\ndata: ' +
        JSON.stringify({ type, sequence_number: sequence++, ...value }) +
        '\n\n',
    )
  emit('response.created', { response: { ...response, status: 'in_progress', output: [] } })
  emit('response.output_item.added', {
    output_index: 0,
    item: { ...item, status: 'in_progress', content: [] },
  })
  emit('response.output_text.delta', { item_id: item.id, output_index: 0, content_index: 0, delta: answer })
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
[projects.${JSON.stringify(cwd)}]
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

const opts = { cwd, mcpServers: [] }
async function connect(run) {
  const agent = launchAgent({ command: 'codex-acp', args: [], env })
  const p = spawn(agent.command, agent.args, { cwd, env: agent.env, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: p.stdout })
  const seen = new Map()
  const replies = new Map()
  const closed = new Promise((resolve) => p.once('close', resolve))
  let id = 0,
    done
  const fail = () => done?.(undefined)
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
      if (item.method === 'session/update' && item.params.update.sessionUpdate === 'agent_message_chunk') {
        const { sessionId, update } = item.params
        replies.set(sessionId, (replies.get(sessionId) ?? '') + update.content.text)
      }
      if (item.id === id && !item.method) done?.(item)
    } catch {}
  })
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Timeout ' + method)), 30000)
      done = (reply) => {
        done = undefined
        clearTimeout(timer)
        if (!reply) return reject(Error('Codex transport closed during ' + method))
        if (reply.error) {
          // Keep the typed signal, never include raw diagnostics or transcripts.
          const { code, data } = reply.error
          return reject(Object.assign(Error('Codex rejected ' + method), { code, reason: data?.reason }))
        }
        resolve(reply.result)
      }
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    })
  try {
    const { agentCapabilities } = await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
    assert.ok(agentCapabilities?.loadSession)
    assert.ok(agentCapabilities?.sessionCapabilities?.resume)
    const ask = async (sessionId, text) => {
      const before = [...requests]
      replies.clear()
      const result = await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
      assert.equal(result?.stopReason, 'end_turn')
      // Local CLI versions can prefix an informational model-metadata warning.
      assert.deepEqual([...replies.keys()], [sessionId])
      assert.ok(
        replies
          .get(sessionId)
          ?.trimEnd()
          .endsWith('ack-' + text),
        'Missing reply on original thread',
      )
      assert.deepEqual(requests, [...before, text], 'Expected exactly one model request per explicit prompt')
    }
    return await run(rpc, seen, ask)
  } finally {
    // Closing stdin gives the ACP supervisor a chance to release the writer.
    // A sent termination signal alone does not mean the process has exited.
    p.stdin.end()
    const terminate = setTimeout(() => p.kill(), 3000)
    const kill = setTimeout(() => p.kill('SIGKILL'), 6000)
    await closed
    clearTimeout(terminate)
    clearTimeout(kill)
    lines.close()
  }
}
try {
  const sessions = []
  await connect(async (rpc, seen, ask) => {
    await connect(async (owner, _, askOwner) => {
      for (const label of ['one', 'two']) {
        const sessionId = (await owner('session/new', opts))?.sessionId
        assert.ok(sessionId)
        await askOwner(sessionId, label)
        sessions.push({ sessionId, label })
      }
      assert.notEqual(sessions[0].sessionId, sessions[1].sessionId)
      console.log('Distinct session IDs in one directory')
      // Idle does not mean that the original app-server released its writer.
      for (const [i, method] of ['session/load', 'session/resume'].entries()) {
        await assert.rejects(rpc(method, { ...opts, sessionId: sessions[i].sessionId }), {
          code: -32600,
          reason: 'thread_active_writer',
        })
      }
      assert.equal(seen.size, 0)
      assert.deepEqual(requests, ['one', 'two'], 'A locked thread must not replay or prompt')
    })
    console.log('Live writer rejected resume and load without re-sending')
    // Retry on the same connection that saw the lock, after the owner exits.
    for (const { sessionId, label } of sessions.toReversed()) {
      const before = [...requests]
      seen.clear()
      assert.ok(await rpc('session/resume', { ...opts, sessionId }))
      assert.equal(seen.size, 0, 'Resume must not replay presentation history')
      assert.deepEqual(requests, before, 'Resume itself must not re-send a prompt')
      await ask(sessionId, 'continue-' + label)
    }
    console.log('Reverse-order resume and one continuation per thread passed')
  })
  await connect(async (rpc, seen) => {
    for (const { sessionId, label } of sessions.toReversed()) {
      seen.clear()
      assert.ok(await rpc('session/load', { ...opts, sessionId }), 'Exact session failed to load')
      assert.deepEqual([...seen], [[sessionId, label + 'continue-' + label]])
    }
    console.log('Load replay verified both original IDs and no duplicated or crossed messages')
    for (const method of ['session/resume', 'session/load']) {
      seen.clear()
      await assert.rejects(rpc(method, { ...opts, sessionId: randomUUID() }), (error) =>
        Number.isInteger(error.code),
      )
      assert.equal(seen.size, 0)
    }
    assert.deepEqual(requests, ['one', 'two', 'continue-two', 'continue-one'])
    console.log('Unknown IDs rejected without fallback or extra model requests')
  })
} finally {
  server.close()
  server.closeAllConnections()
  await rm(home, { recursive: true, force: true, maxRetries: 4 })
  await rm(cwd, { recursive: true, force: true })
}
