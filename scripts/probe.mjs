// Probe without prompting a model. --sessions creates an empty session per peer.
import { launchAgent } from '../lib/host/acp-defaults.js'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const cwd = await mkdtemp(join(tmpdir(), 'sat-'))
const withSessions = process.argv.includes('--sessions')
async function probe(command, ...args) {
  const agent = launchAgent({ command, args, env: {} })
  const p = spawn(agent.command, agent.args, {
    env: { ...process.env, ...agent.env },
    cwd,
    stdio: ['pipe', 'pipe', 'ignore'],
    detached: process.platform !== 'win32',
  })
  const result = { command }
  let seq = 0,
    complete
  const fail = () => complete?.(null)
  p.on('error', fail)
  p.on('exit', fail)
  p.stdin.on('error', fail)
  createInterface({ input: p.stdout }).on('line', (line) => {
    try {
      const message = JSON.parse(line)
      if (message.id === seq && !message.method) complete?.(message.result ?? null)
    } catch {}
  })
  const rpc = (method, params) =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 20000)
      complete = (value) => {
        clearTimeout(timer)
        resolve(value)
      }
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }) + '\n')
    })
  try {
    const init = await rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
    result.initialized = init?.protocolVersion === 1
    if (!result.initialized) {
      process.exitCode = 1
      return
    }
    const caps = init.agentCapabilities ?? {}
    Object.assign(result, {
      load: !!caps.loadSession,
      list: !!caps.sessionCapabilities?.list,
      mcpHttp: !!caps.mcpCapabilities?.http,
    })
    if (!withSessions) return
    const opts = { cwd, mcpServers: [] }
    const sessionId = (await rpc('session/new', opts))?.sessionId
    result.created = !!sessionId
    if (sessionId && caps.loadSession) result.loaded = !!(await rpc('session/load', { ...opts, sessionId }))
    if (!sessionId || result.loaded === false) process.exitCode = 1
  } finally {
    console.log(JSON.stringify(result))
    p.stdin.end()
    if (p.pid && p.exitCode === null) {
      try {
        if (process.platform === 'win32') p.kill()
        else process.kill(-p.pid, 'SIGTERM')
      } catch {}
    }
  }
}
try {
  await Promise.all([probe('claude-agent-acp'), probe('codex-acp'), probe('opencode', 'acp'), probe('pi-acp')])
} finally {
  await rm(cwd, { recursive: true, force: true })
}
