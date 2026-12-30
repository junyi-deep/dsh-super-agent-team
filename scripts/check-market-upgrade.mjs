// Exercise the same immutable Git packages as Discover, outside the source
// workspace and without a build or credentials from an existing DSH profile.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import semver from 'semver'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const { plugins } = read('index.json')
const team = plugins.find((p) => p.name === 'dsh-super-agent-team')
const bridge = plugins.find((p) => p.name === 'dsh-agent-bridge')
assert.ok(team?.versions[1] && bridge?.versions[0], 'Expected Team upgrade and Agent Bridge market pins')
const targets = [team, bridge]
const repo = 'junyi-deep/dsh-super-agent-team'

// A .cmd shim would parse &path: again. Use the CLI installed by npm -g in
// the Windows workflow and pass the complete Git spec as one argv element.
function windowsPnpm() {
  const active = process.env.npm_execpath
  if (active && /[\\/]pnpm\.[cm]?js$/i.test(active)) return [process.execPath, active]
  const root = execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', 'root', '-g'], {
    encoding: 'utf8',
  }).trim()
  const dir = join(root, 'pnpm')
  const bin = resolve(dir, read(join(dir, 'package.json')).bin.pnpm)
  if (/\.[cm]?js$/i.test(bin)) return [process.execPath, bin]
  if (existsSync(bin + '.exe')) return [bin + '.exe']
  if (/\.exe$/i.test(bin)) return [bin]
  throw Error('Expected an npm-installed pnpm JavaScript entry or Windows executable')
}
const [command, ...prefix] = process.platform === 'win32' ? windowsPnpm() : ['pnpm']
const cwd = mkdtempSync(join(tmpdir(), 'sat-market-'))
const profile = join(cwd, 'package.json')
const installed = (plugin) => join(cwd, 'node_modules', plugin.name)
const run = (file, args) => execFileSync(file, args, { cwd, stdio: 'inherit' })
const expected = new Map()

function checkProfile() {
  const deps = read(profile).dependencies ?? {}
  for (const plugin of targets) {
    const pin = expected.get(plugin)
    const dir = installed(plugin)
    if (!pin) {
      assert.equal(deps[plugin.name], undefined, plugin.name)
      assert.ok(!existsSync(dir), plugin.name + ' still installed')
      continue
    }
    const manifest = read(join(dir, 'package.json'))
    assert.equal(manifest.name, plugin.name)
    assert.equal(manifest.version, pin.version)
    assert.equal(manifest.engines.dsh, pin.dsh)
    assert.equal(manifest.scripts, undefined)
    const saved = deps[plugin.name]
    // pnpm may normalize the GitHub transport. DSH identifies a package by its
    // repo and path, and only offers updates when the full commit is retained.
    const [origin, ...parts] = saved.split('#')
    assert.equal(
      origin
        .replace(/^(?:github:|(?:git\+)?(?:https|ssh):\/\/(?:git@)?github\.com\/|git@github\.com:)/, '')
        .replace(/\.git$/, ''),
      repo,
    )
    assert.deepEqual(parts, [pin.fragment])
    pin.saved ??= saved
    assert.equal(saved, pin.saved, plugin.name + ' source changed unexpectedly')
    for (const file of [
      manifest.dsh.bundle.patch,
      ...Object.values(manifest.exports),
      // 0.11.1 used {types, default} conditional imports for the built-in ACP.
      ...Object.values(manifest.imports ?? {}).map((entry) => entry.default ?? entry),
    ])
      assert.ok(readFileSync(join(dir, file)).length, file)
    if (plugin === team && semver.gte(pin.version, '0.12.0-0'))
      assert.ok(!manifest.dependencies['pi-acp'] && !existsSync(join(dir, 'lib/acp')))
  }
}

function add(plugin, version = plugin.versions[0]) {
  const { commit } = version.source
  assert.match(commit, /^[a-f0-9]{40}$/)
  const fragment = commit + (plugin === bridge ? '&path:/agent-bridge' : '')
  const { spec } = marketInstallTarget(plugin.name, version)
  assert.equal(spec, 'git+https://github.com/' + repo + '.git#' + fragment)
  console.log('Installing', plugin.name, version.version, spec)
  run(command, [...prefix, 'add', spec, '--save-exact', '--ignore-scripts'])
  expected.set(plugin, { version: version.version, dsh: version.engines.dsh, fragment })
  checkProfile()
}

function remove(plugin) {
  run(command, [...prefix, 'remove', plugin.name])
  expected.delete(plugin)
  checkProfile()
}

try {
  writeFileSync(profile, JSON.stringify({ name: 'sat-upgrade-test', private: true }))
  writeFileSync(
    join(cwd, 'pnpm-workspace.yaml'),
    'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\nignoreScripts: true\n',
  )
  // Upgrade the combined Team before introducing Bridge. Each plugin has
  // its own release history, and Bridge has no predecessor on its first run.
  for (const plugin of targets) {
    const [latest, previous] = plugin.versions
    if (previous) {
      assert.ok(semver.gt(latest.version, previous.version))
      add(plugin, previous)
    }
    add(plugin)
  }
  remove(team)
  const acp = join(installed(bridge), 'lib/acp')
  const host = join(acp, 'lib/host/composition')
  // Git for Windows may check out CRLF. Compare shipped bytes with the source blob.
  assert.deepEqual(
    readFileSync(join(host, 'claude-settings.mjs')),
    execFileSync('git', ['cat-file', 'blob', 'HEAD:scripts/claude-settings.mjs']),
  )
  assert.match(readFileSync(join(host, 'installed-profile-registry.js'), 'utf8'), /new ClaudeSettings\(/)
  assert.match(readFileSync(join(host, 'profile-adapter.js'), 'utf8'), /satSettings\.beforeUse\(/)
  run(process.execPath, [resolve('scripts/check-claude-handback.mjs'), acp])
  add(team)
  remove(bridge)
  run(process.execPath, [
    '--input-type=module',
    '-e',
    "import { intakeSource } from 'dsh-super-agent-team/intake'; if (!intakeSource.parse) process.exit(1)",
  ])
  add(bridge)
  remove(team)
  remove(bridge)
  console.log('Verified independent upgrades, reinstalls and removal of both market packages')
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 })
}
