import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { evaluate } from '@deepseek-ai/cordis-plugin-loader'
import { test } from 'node:test'
import { launchAgent, seedAgents } from '../src/host/acp-defaults.ts'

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

test('resolve each bundled bridge from its pinned dependency without shell expansion', () => {
  for (const command of ['claude-agent-acp', 'codex-acp', 'pi-acp']) {
    const args = Object.freeze(['a b', '--opt', 'c&d'])
    const original = Object.freeze({ command, args, name: 'custom', env: { LANG: 'zh_CN' } })
    const resolved = launchAgent(original)
    assert.equal(resolved.command, process.execPath)
    assert.ok(isAbsolute(resolved.args[0]!))
    assert.ok(existsSync(resolved.args[0]!))
    assert.ok(resolved.args[0]!.includes(command))
    assert.deepEqual(resolved.args.slice(1), args)
    assert.equal(resolved.env.LANG, 'zh_CN')
    assert.equal(resolved.name, original.name)
  }
})

test('explicit executable paths and native ACP commands pass through untouched', () => {
  for (const command of ['/opt/custom path/pi-acp', 'opencode', 'custom-acp', 'toString']) {
    const original = { command, args: ['acp'], env: {} }
    assert.equal(launchAgent(original), original)
  }
})

test('built-in and legacy entries defer to the standalone bundle in either order', () => {
  const yaml = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const guards = [...yaml.matchAll(/^      disabled: !!js "(.*)"$/gm)]
  assert.equal(guards.length, 2)
  const team = 'dsh-super-agent-team'
  const adapter = '@zaimokuza/dsh-acp-adapter'
  for (const [, condition] of guards) {
    const disabled = (...startedBundles: string[]) =>
      evaluate(
        { get: (key: string) => (key === 'profileContext' ? { startedBundles } : undefined) },
        condition!,
      )
    assert.equal(disabled(team), false)
    assert.equal(disabled(team, adapter), true)
    assert.equal(disabled(adapter, team), true)
  }
})

test('DSH profiles with autoInstallPeers off still receive Claude SDK peers', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const name of ['@anthropic-ai/sdk', '@modelcontextprotocol/sdk', 'zod']) {
    assert.match(manifest.dependencies[name], /^\d+\.\d+\.\d+$/)
  }
})
