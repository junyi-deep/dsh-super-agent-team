import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { basename, isAbsolute, posix, win32 } from 'node:path'

export const bridges = new Map<string, { cli: string; variable: string }>([
  ['claude-agent-acp', { cli: 'claude', variable: 'CLAUDE_CODE_EXECUTABLE' }],
  ['codex-acp', { cli: 'codex', variable: 'CODEX_PATH' }],
  ['pi-acp', { cli: 'pi', variable: 'PI_ACP_PI_COMMAND' }],
])

type Environment = Readonly<Record<string, string | undefined>>
function value(env: Environment, name: string, windows = process.platform === 'win32') {
  if (!windows) return env[name]
  const key = Object.keys(env).find((k) => k.toUpperCase() === name)
  return key ? env[key] : undefined
}

// A desktop process may have inherited PATH before a package manager was installed.
// Only use absolute, drive-qualified roots. Never add the workspace or a relative bin.
function absoluteWindows(path: string) {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\]+\\[^\\]+/.test(path)
}
export function windowsPath(host: Environment) {
  const get = (key: string) => value(host, key, true)
  const paths = (get('PATH') ?? '').split(';').map((s) => s.replace(/^"(.*)"$/, '$1'))
  function add(key: string, ...parts: string[]) {
    const root = get(key)
    if (root && absoluteWindows(root)) paths.push(win32.join(root, ...parts))
  }
  add('USERPROFILE', '.local', 'bin')
  add('APPDATA', 'npm')
  add('NPM_CONFIG_PREFIX')
  add('PNPM_HOME')
  add('LOCALAPPDATA', 'pnpm')
  add('SCOOP', 'shims')
  add('USERPROFILE', 'scoop', 'shims')
  add('LOCALAPPDATA', 'Microsoft', 'WinGet', 'Links')
  add('LOCALAPPDATA', 'Microsoft', 'WindowsApps')
  add('USERPROFILE', '.bun', 'bin')
  add('USERPROFILE', '.opencode', 'bin')
  add('VOLTA_HOME', 'bin')
  add('LOCALAPPDATA', 'Volta', 'bin')
  add('PROGRAMFILES', 'nodejs')
  return [...new Set(paths.filter(absoluteWindows))].join(';')
}

export function cliCandidates(
  cli: string,
  command: string,
  path: string,
  windows = process.platform === 'win32',
) {
  const { delimiter, dirname, join } = windows ? win32 : posix
  const isAbsolute = windows ? absoluteWindows : posix.isAbsolute
  if (!isAbsolute(command) && /[\/\\]/.test(command)) return []
  const paths = isAbsolute(command)
    ? [command]
    : path
        .split(delimiter)
        .map((s) => s.replace(/^"(.*)"$/, '$1'))
        .filter(isAbsolute)
        .map((dir) => join(dir, command))
  if (!windows) return paths
  return paths.flatMap((file) => {
    if (cli === 'claude') {
      const native = /\.exe$/i.test(file) ? file : file + '.exe'
      if (command !== cli) return [native]
      return [
        native,
        join(dirname(file), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      ]
    }
    if (/\.(exe|cmd|bat|com)$/i.test(file)) return [file]
    // The upstream OpenCode launcher validates its npm shim before using it.
    return (cli === 'opencode' ? ['.exe', '.cmd'] : ['.exe', '.cmd', '.bat', '.com']).map((ext) => file + ext)
  })
}

export async function findCli(
  { cli, variable, executable }: { cli: string; variable?: string; executable?: string },
  env: Environment,
  host: Environment = process.env,
) {
  const command = variable && (value(env, variable) ?? value(host, variable))
  const path = value(env, 'PATH') ?? (process.platform === 'win32' ? windowsPath(host) : (host.PATH ?? ''))
  const files = cliCandidates(cli, executable || command || cli, path)
  // Early Team installations put Pi in a private tools directory. Resolve
  // just that executable, never prepend its bundled tools to other agents' PATH.
  if (cli === 'pi' && !command && !executable && value(env, 'PATH') === undefined &&
      process.platform !== 'win32' && host.HOME && posix.isAbsolute(host.HOME)) {
    files.push(posix.join(host.HOME, '.local/share/dsh-super-agent-team/tools/node_modules/.bin/pi'))
  }
  for (const file of files) {
    try {
      if (!(await stat(file)).isFile()) continue
      await access(file, constants.X_OK)
      return file
    } catch {
      // Missing or inaccessible commands are not usable.
    }
  }
}

export async function scanAgents(agents: Record<string, { command: string; env: Environment }>) {
  const checks = Object.entries(agents).flatMap(([id, agent]) => {
    const native =
      agent.command === 'opencode' ||
      (isAbsolute(agent.command) && /^opencode(?:\.exe|\.cmd)?$/i.test(basename(agent.command)))
    const bridge = native ? { cli: 'opencode', executable: agent.command } : bridges.get(agent.command)
    return bridge
      ? [findCli(bridge, agent.env).then((path) => ({ id, cli: bridge.cli, found: !!path, path }))]
      : []
  })
  return Promise.all(checks)
}

// The configured runtime and the command determine the product. Display names
// and registry catalog labels are editable and must never select an account.
export function profileEngine(id: string, profile: { command: string; runtime?: string }) {
  const runtime = profile.runtime ?? id
  if (runtime === 'claude' || runtime === 'codex') return runtime
  if (profile.runtime) return 'external'
  const cmd = win32.basename(profile.command).replace(/\.(?:exe|cmd|bat)$/i, '')
  switch (cmd) {
    case 'claude-agent-acp': return 'claude'
    case 'codex-acp': return 'codex'
    case 'pi-acp': return 'pi'
    case 'opencode': return 'opencode'
    default: return 'external'
  }
}
