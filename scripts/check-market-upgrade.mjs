// Exercise the same immutable Git packages as Discover, outside the source
// workspace and without a build or credentials from an existing DSH profile.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const pkg = read('package.json')
const plugin = read('index.json').plugins.find((entry) => entry.name === pkg.name)
const [latest, previous] = plugin.versions
assert.equal(latest.version, pkg.version)
assert.notEqual(latest.version, previous.version)
const cwd = mkdtempSync(join(tmpdir(), 'sat-market-'))
const install = join(cwd, 'node_modules', pkg.name)
const run = (command, args) => execFileSync(command, args, { cwd, stdio: 'inherit' })
try {
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({ name: 'sat-upgrade-test', private: true }),
  )
  writeFileSync(
    join(cwd, 'pnpm-workspace.yaml'),
    'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n',
  )
  for (const release of [previous, latest]) {
    const { spec } = marketInstallTarget(pkg.name, release)
    assert.match(
      spec,
      /^git\+https:\/\/github\.com\/junyi-deep\/dsh-super-agent-team\.git#[a-f0-9]{40}$/,
    )
    console.log('Installing', release.version, spec)
    const args = ['add', spec, '--save-exact', '--ignore-scripts']
    if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', 'pnpm.cmd', ...args])
    else run('pnpm', args)
    const manifest = read(join(install, 'package.json'))
    assert.equal(manifest.version, release.version)
    assert.equal(manifest.name, pkg.name)
    assert.equal(manifest.scripts, undefined)
    assert.ok(
      read(join(cwd, 'package.json')).dependencies[pkg.name].endsWith('#' + release.source.commit),
    )
    for (const file of [manifest.dsh.bundle.patch, ...Object.values(manifest.exports)]) {
      assert.ok(readFileSync(join(install, file)).length, file)
    }
  }
  const acp = join(install, 'lib/acp')
  const host = join(acp, 'lib/host/composition')
  // Git for Windows may check out CRLF. Compare shipped bytes with the source blob.
  assert.deepEqual(
    readFileSync(join(host, 'claude-settings.mjs')),
    execFileSync('git', ['cat-file', 'blob', 'HEAD:scripts/claude-settings.mjs']),
  )
  assert.match(
    readFileSync(join(host, 'installed-profile-registry.js'), 'utf8'),
    /new ClaudeSettings\(/,
  )
  assert.match(readFileSync(join(host, 'profile-adapter.js'), 'utf8'), /satSettings\.beforeUse\(/)
  run(process.execPath, [resolve('scripts/check-claude-handback.mjs'), acp])
  run(process.execPath, [
    '--input-type=module',
    '-e',
    "import { intakeSource } from 'dsh-super-agent-team/intake'; if (!intakeSource.parse) process.exit(1)",
  ])
  console.log('Verified prebuilt upgrade', previous.version, '→', latest.version)
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 })
}
