// Exercise the same Team Git packages as Discover, outside the source
// workspace and without a build or credentials from an existing DSH profile.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import semver from 'semver'
import { checkMarket } from './market.mjs'
import { repository, teamArgs } from './team.mjs'

teamArgs()
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const team = checkMarket(read('index.json'))
const [latest, previous] = team.versions
assert(previous && semver.gt(latest.version, previous.version), 'Expected two increasing Team market pins')

// Use the CLI installed by npm -g in the Windows workflow and pass the
// complete Git spec as one argv element.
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
const installed = join(cwd, 'node_modules', team.name)
const run = (file, args) => execFileSync(file, args, { cwd, stdio: 'inherit' })

function install(version) {
  const { commit } = version.source
  const { spec } = marketInstallTarget(team.name, version)
  assert.match(commit, /^[a-f0-9]{40}$/)
  console.log('Installing', team.name, version.version, spec)
  run(command, [...prefix, 'add', spec, '--save-exact', '--ignore-scripts'])
  const manifest = read(join(installed, 'package.json'))
  assert.equal(manifest.name, team.name)
  assert.equal(manifest.version, version.version)
  assert.equal(manifest.engines.dsh, version.engines.dsh)
  assert.equal(manifest.scripts, undefined)
  // pnpm may normalize the GitHub transport. DSH identifies updates by
  // repository, root path and the full commit.
  const [origin, ...parts] = read(profile).dependencies[team.name].split('#')
  assert.equal(
    origin
      .replace(/^(?:github:|(?:git\+)?(?:https|ssh):\/\/(?:git@)?github\.com\/|git@github\.com:)/, '')
      .replace(/\.git$/, ''),
    repository,
  )
  assert.deepEqual(parts, [commit])
  for (const file of [manifest.dsh.bundle.patch, ...Object.values(manifest.exports)])
    assert.ok(readFileSync(join(installed, file)).length, file)
  assert(!manifest.dependencies['pi-acp'] && !manifest.dependencies['dsh-agent-bridge'])
  assert(!existsSync(join(installed, 'lib/acp')))
  assert(!existsSync(join(cwd, 'node_modules/dsh-agent-bridge')))
}

function remove() {
  run(command, [...prefix, 'remove', team.name])
  assert.equal(read(profile).dependencies?.[team.name], undefined)
  assert(!existsSync(installed))
}

try {
  writeFileSync(profile, JSON.stringify({ name: 'sat-upgrade-test', private: true }))
  writeFileSync(
    join(cwd, 'pnpm-workspace.yaml'),
    'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\nignoreScripts: true\n',
  )
  install(previous)
  install(latest)
  run(process.execPath, [
    '--input-type=module',
    '-e',
    "import { intakeSource } from 'dsh-super-agent-team/intake'; if (!intakeSource.parse) process.exit(1)",
  ])
  remove()
  install(latest)
  remove()
  console.log('Verified standalone Team upgrade, removal and reinstall from market pins')
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 })
}
