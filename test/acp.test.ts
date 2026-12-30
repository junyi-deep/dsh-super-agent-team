import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { cliCandidates, findCli, scanAgents } from '../src/host/local-agents.ts'
import { isAbsolute, join } from 'node:path'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'
import { test } from 'node:test'
import { launchAgent, seedAgents } from '../src/host/acp-defaults.ts'

const { claudeSignedOut } = await import(new URL('../scripts/acp-command-bridge.mjs', import.meta.url).href)

test('only an explicit signed-out Claude status blocks the advertised model route', async () => {
  const signal = new AbortController().signal
  let state = 'unauthenticated'
  let calls = 0
  const connection = {
    agentInfo: { name: '@agentclientprotocol/claude-agent-acp' },
    agentCapabilities: { auth: { status: {} } },
    rpc(method: string, send: (agent: unknown) => unknown, options: { signal: AbortSignal }, ms: number) {
      assert.equal(method, 'auth/status')
      assert.equal(options.signal, signal)
      assert.ok(ms > 0 && ms < 10000)
      return send({
        request(name: string, params: unknown) {
          calls++
          assert.equal(name, method)
          assert.deepEqual(params, {})
          return { state }
        },
      })
    },
  }
  assert.equal(await claudeSignedOut({ ...connection, agentInfo: { name: 'other' } }, signal), false)
  assert.equal(await claudeSignedOut({ ...connection, agentCapabilities: {} }, signal), false)
  assert.equal(calls, 0)
  assert.equal(await claudeSignedOut(connection, signal), true)
  for (state of ['unknown', 'authenticated']) assert.equal(await claudeSignedOut(connection, signal), false)
  assert.equal(calls, 3)
})

test('the first profile edit seeds four editable agents without touching other settings', () => {
  const current = Object.freeze({ aiApproval: false })
  const seeded = seedAgents(current)
  assert.deepEqual(seeded, {
    aiApproval: false,
    agents: {
      claude: { name: 'Claude Code', command: 'claude-agent-acp', runtime: 'claude' },
      codex: { name: 'Codex', command: 'codex-acp', runtime: 'codex' },
      opencode: { name: 'OpenCode', command: 'opencode', args: ['acp'] },
      pi: { name: 'Pi', command: 'pi-acp' },
    },
  })
  assert.equal(seedAgents(seeded), seeded)
})

test('preserve edited profiles and intentional removal of all agents', () => {
  for (const agents of [{}, { private: { command: 'custom', name: 'Local' } }]) {
    const existing = { agents }
    assert.equal(seedAgents(existing), existing)
  }
})

test('route preset commands through the local CLI launcher without shell expansion', () => {
  for (const command of ['claude-agent-acp', 'codex-acp', 'pi-acp']) {
    const args = Object.freeze(['a b', '--opt', 'c&d'])
    const original = Object.freeze({ command, args, name: 'custom', env: { LANG: 'zh_CN' } })
    const resolved = launchAgent(original)
    assert.equal(resolved.command, process.execPath)
    assert.ok(isAbsolute(resolved.args[0]!))
    assert.ok(resolved.args[0]!.endsWith('acp-run.js'))
    assert.deepEqual(resolved.args.slice(1), [command, ...args])
    assert.equal(resolved.env.LANG, 'zh_CN')
    assert.equal(resolved.name, original.name)
  }
})

test('explicit executable paths and native ACP commands pass through untouched', () => {
  for (const command of ['/opt/custom path/pi-acp', 'custom-acp', 'toString']) {
    const original = { command, args: ['acp'], env: {} }
    assert.equal(launchAgent(original), original)
  }
})

test('the built-in entry defers to the standalone bundle in either order', () => {
  const yaml = readFileSync(new URL('../plugins/agent-bridge/cordis.patch.yml', import.meta.url), 'utf8')
  const guards = [...yaml.matchAll(/^      disabled: !!js "(.*)"$/gm)]
  assert.equal(guards.length, 1)
  assert.doesNotMatch(yaml, /legacy-preset/)
  const bridge = 'dsh-agent-bridge'
  const adapter = '@zaimokuza/dsh-acp-adapter'
  for (const [, condition] of guards) {
    const disabled = (...startedBundles: string[]) =>
      evaluate(
        { get: (key: string) => (key === 'profileContext' ? { startedBundles } : undefined) },
        condition!,
      )
    assert.equal(disabled(bridge), false)
    assert.equal(disabled(bridge, adapter), true)
    assert.equal(disabled(adapter, bridge), true)
  }
})

test('runtime manifest and lock exclude Codex and Claude platform packages', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const name of ['@agentclientprotocol/codex-acp', '@agentclientprotocol/claude-agent-acp']) {
    assert.ok(manifest.devDependencies[name])
    assert.equal(manifest.dependencies[name], undefined)
  }
  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8')
  assert.doesNotMatch(lock, /@openai\/codex@|@anthropic-ai\/claude-agent-sdk-(win32|darwin|linux)/)
})

test('scan detects CLI installation and removal and returns resolved paths to the owner without executing CLI code', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sat cli '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, process.platform === 'win32' ? 'codex.cmd' : 'codex')
  const profiles = {
    work: { command: 'codex-acp', env: { PATH: dir, CODEX_PATH: 'codex' } },
    private: { command: 'codex-acp', env: { PATH: '', CODEX_PATH: process.execPath } },
    other: { command: '/custom/path', env: {} },
  }
  const missing = [
    { id: 'work', cli: 'codex', found: false, path: undefined },
    { id: 'private', cli: 'codex', found: true, path: process.execPath },
  ]
  assert.deepEqual(await scanAgents(profiles), missing)
  await writeFile(path, 'not a runnable program', { mode: 0o755 })
  assert.deepEqual(await scanAgents(profiles), [{ id: 'work', cli: 'codex', found: true, path }, missing[1]])
  await rm(path)
  assert.deepEqual(await scanAgents(profiles), missing)
})

test('Windows supports npm launchers and absolute overrides without searching a project directory', () => {
  const path = ';"C:\\Program Files\\tools";.;relative'
  const candidates = cliCandidates('codex', 'codex', path, true)
  assert.equal(candidates.length, 4)
  assert.equal(candidates[1], 'C:\\Program Files\\tools\\codex.cmd')
  assert.deepEqual(cliCandidates('pi', 'D:\\pi.cmd', path, true), ['D:\\pi.cmd'])
  assert.deepEqual(cliCandidates('claude', 'claude', path, true), [
    'C:\\Program Files\\tools\\claude.exe',
    'C:\\Program Files\\tools\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
  ])
  assert.deepEqual(cliCandidates('pi', '.\\pi.cmd', path, true), [])
})

test('native OpenCode uses the exact configured path even outside PATH', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sat opencode '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, process.platform === 'win32' ? 'opencode.exe' : 'opencode')
  await writeFile(path, 'not a runnable program', { mode: 0o755 })
  assert.deepEqual(await scanAgents({ custom: { command: path, env: { PATH: '' } } }), [
    { id: 'custom', cli: 'opencode', found: true, path },
  ])
})

test(
  'Pi from the previous private tools directory is a last resort only',
  { skip: process.platform === 'win32' },
  async (t) => {
    const HOME = await mkdtemp(join(tmpdir(), 'bridge-pi-'))
    t.after(() => rm(HOME, { recursive: true, force: true }))
    const folder = join(HOME, '.local/share/dsh-super-agent-team/tools/node_modules/.bin')
    await mkdir(folder, { recursive: true })
    const file = join(folder, 'pi')
    await writeFile(file, 'not executed', { mode: 0o700 })
    const host = { HOME, PATH: '' }
    const bridge = { cli: 'pi', variable: 'PI_ACP_PI_COMMAND' }
    assert.equal(await findCli(bridge, {}, host), file)
    assert.equal(await findCli(bridge, { PATH: '/no-cli' }, host), undefined)
    assert.equal(await findCli(bridge, { PI_ACP_PI_COMMAND: '/missing-pi' }, host), undefined)
    await writeFile(join(HOME, 'pi'), 'not executed', { mode: 0o700 })
    assert.equal(await findCli(bridge, {}, { ...host, PATH: HOME }), join(HOME, 'pi'))
  },
)

test('only structured Codex setup rejections can mark a new prompt unsent, never leaking the backend', async () => {
  const { codexRestoreIssue, codexRestoreMessage } = await import(
    new URL('../scripts/acp-recovery.mjs', import.meta.url).href
  )
  for (const [reason, keyword] of [
    ['thread_active_writer', '客户端'],
    ['model_provider_mismatch', '不一致'],
    ['model_provider_not_configured', '找不到'],
    ['model_provider_policy_conflict', '策略'],
  ]) {
    const rpc = {
      code: -32600,
      data: { reason, details: 'private-provider-error', threadId: 'private-thread' },
    }
    const hint = codexRestoreMessage(rpc, 'zh-CN', true)
    assert.ok(hint.includes(keyword))
    assert.match(hint, /未发送/)
    assert.doesNotMatch(hint, /private/)
    assert.doesNotMatch(codexRestoreMessage(rpc, 'zh', false), /未发送/)
    assert.match(codexRestoreMessage(rpc, 'en', true), /not sent/)
    assert.equal(
      codexRestoreIssue(rpc),
      reason === 'thread_active_writer' ? 'ACP_CODEX_SESSION_IN_USE' : 'ACP_CODEX_PROVIDER_CHANGED',
    )
    assert.equal(codexRestoreIssue({ ...rpc, code: -32603 }), undefined)
  }
  for (const data of [null, {}, 'thread_active_writer', { reason: 'toString' }, { reason: 'unknown' }])
    assert.equal(codexRestoreMessage({ code: -32600, data }, 'zh', true), undefined)
})
