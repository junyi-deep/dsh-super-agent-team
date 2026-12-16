// One-time repair for profiles which also install the standalone adapter.
// Work on a sibling so relative file/link specs keep their original meaning.
// Never remove the live adapter, edit the profile manifest, or delete a lock.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parse } from 'yaml'

const adapter = '@zaimokuza/dsh-acp-adapter'
const team = 'dsh-super-agent-team'
const store = '@deepseek-ai/dsh-session-store'
const root = resolve(process.argv[2] ?? '.')
const manifest = join(root, 'package.json')
const lock = join(root, 'pnpm-lock.yaml')
const workspace = join(root, 'pnpm-workspace.yaml')
const read = (file) => readFileSync(file, 'utf8')
const original = read(manifest)
const originalLock = read(lock)
const settings = read(workspace)
const deps = JSON.parse(original).dependencies
if (!deps?.[team] || !deps[adapter]) throw Error('仅适用于同时安装团队插件和独立 ACP 的配置。')
if (!existsSync(join(root, 'node_modules', team, 'lib/acp/lib/index.js'))) throw Error('请先升级团队插件。')
const hasStore = (text) =>
  Object.keys(parse(text).packages ?? {}).some((name) => name.startsWith(store + '@'))
if (!hasStore(originalLock)) {
  console.log('无需修复，当前锁文件没有独立的会话库。')
  process.exit(0)
}
if (parse(settings).autoInstallPeers !== false) throw Error('请检查 DSH 配置中的 autoInstallPeers。')
const pnpm = (cwd, ...args) =>
  execFileSync('pnpm', [...args, '--offline', '--ignore-scripts'], {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
const temp = mkdtempSync(join(dirname(root), '.sat-peer-'))
try {
  const copy = (name) => cpSync(join(root, name), join(temp, name), { recursive: true })
  for (const name of ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches'])
    if (existsSync(join(root, name))) copy(name)
  // Only the temporary first pass omits ACP, so its existing patch can be unused.
  if (parse(settings).patchedDependencies)
    writeFileSync(
      join(temp, 'pnpm-workspace.yaml'),
      JSON.stringify({ ...parse(settings), allowUnusedPatches: true }),
    )
  pnpm(temp, 'remove', adapter, '--lockfile-only')
  copy('package.json')
  copy('pnpm-workspace.yaml')
  pnpm(temp, 'install', '--lockfile-only', '--no-frozen-lockfile')
  const next = read(join(temp, 'pnpm-lock.yaml'))
  if (hasStore(next)) throw Error('其他插件仍依赖会话库，未改动当前配置。')
  const previous = parse(originalLock).packages
  for (const [key, value] of Object.entries(parse(next).packages)) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(value))
      throw Error('检测到额外依赖变更，修复已停止。')
  }
  if (process.argv[3] !== '--apply') {
    console.log('检查通过。完全退出 DSH 后，在命令末尾加 --apply 执行修复。')
  } else {
    if (read(manifest) !== original || read(lock) !== originalLock || read(workspace) !== settings)
      throw Error('检查期间配置发生变化，请重新运行。')
    const backup = lock + '.sat-backup-' + Date.now()
    writeFileSync(backup, originalLock, { flag: 'wx', mode: 0o600 })
    try {
      writeFileSync(lock, next)
      pnpm(root, 'install', '--frozen-lockfile')
      if (existsSync(join(root, 'node_modules', store))) throw Error('独立会话库仍存在。')
      console.log('已修复。原锁文件保存在 ' + backup)
    } catch (error) {
      writeFileSync(lock, originalLock)
      pnpm(root, 'install', '--frozen-lockfile')
      throw error
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
