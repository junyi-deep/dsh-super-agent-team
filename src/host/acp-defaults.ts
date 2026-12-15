import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const bridges = new Map([
  ['claude-agent-acp', '@agentclientprotocol/claude-agent-acp'],
  ['codex-acp', '@agentclientprotocol/codex-acp'],
  ['pi-acp', 'pi-acp'],
])

// Persist ordinary editable data. DSH's unset operation restores inherited
// defaults, so seed the user layer once and respect even an explicit empty map.
export function seedAgents(current: Record<string, unknown>) {
  if (Object.hasOwn(current, 'agents')) return current
  return {
    ...current,
    agents: {
      claude: { name: 'Claude Code', command: 'claude-agent-acp', runtime: 'claude' },
      codex: { name: 'Codex', command: 'codex-acp', runtime: 'codex' },
      opencode: { name: 'OpenCode', command: 'opencode', args: ['acp'] },
      pi: { name: 'Pi', command: 'pi-acp' },
    },
  }
}

// Resolve from this package on every host start. Never store a user-specific
// path in DSH or rely on a global npm bin directory. Custom paths pass through.
export function launchAgent<
  T extends { command: string; args: readonly string[]; env: Readonly<Record<string, string>> },
>(agent: T) {
  const pkg = bridges.get(agent.command)
  if (!pkg) return agent
  const manifest = require.resolve(pkg + '/package.json')
  const { bin } = require(manifest) as { bin: Record<string, string> }
  const entry = bin[agent.command]
  if (!entry) throw new Error('Missing ACP executable in ' + pkg)
  return {
    ...agent,
    command: process.execPath,
    args: [resolve(dirname(manifest), entry), ...agent.args],
    env: process.versions.electron ? { ...agent.env, ELECTRON_RUN_AS_NODE: '1' } : agent.env,
  }
}
