// Exercise a real Team export and index update in an isolated repository.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { checkMarket } from './market.mjs'
import { readManifest, teamArgs } from './team.mjs'

teamArgs()
const pkg = readManifest()
const index = JSON.parse(readFileSync('index.json', 'utf8'))
const published = checkMarket(index)
const cwd = mkdtempSync(join(tmpdir(), 'sat-release-check-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const script = (name) => resolve('scripts', name + '.mjs')
const update = (...args) =>
  execFileSync(process.execPath, [script('update-market'), ...args], { cwd, env, stdio: 'pipe' })
const read = (file) => JSON.parse(readFileSync(join(cwd, file), 'utf8'))
const write = (file, data) => writeFileSync(join(cwd, file), JSON.stringify(data, null, 2) + '\n')
try {
  const out = join(cwd, 'runtime')
  execFileSync(process.execPath, [script('export-dist'), out, 'team'])
  git('init', '-q')
  git('--work-tree=' + out, 'add', '--force', '--all', '--', '.')
  const tree = git('write-tree')
  const commit = (message) =>
    git('-c', 'user.name=CI', '-c', 'user.email=ci@example.invalid', 'commit-tree', tree, '-m', message)
  const sha = commit('local-only')
  assert.deepEqual(JSON.parse(git('show', sha + ':package.json')), pkg)
  cpSync('plugins/team/package.json', join(cwd, 'plugins/team/package.json'))

  // Rehearse a new release even when HEAD already has its public pin. Remove
  // that version only from this temporary copy, keeping all historical pins.
  const team = index.plugins.find((p) => p.name === pkg.name)
  if (published.versions[0].version === pkg.version) team.versions.shift()
  write('index.json', index)
  const workspace = JSON.parse(readFileSync('package.json', 'utf8'))
  write('package.json', { ...workspace, version: team.versions[0].version })
  assert.throws(() => update(sha, 'agent-bridge'), /Usage:/)
  assert.throws(() => update(sha, 'team', 'agent-bridge'), /Usage:/)
  assert.deepEqual(read('index.json'), index)

  update(sha, 'team')
  const actual = read('index.json')
  const [latest, ...history] = checkMarket(actual).versions
  assert.equal(latest.version, pkg.version)
  assert.equal(latest.source.commit, sha)
  assert.equal(latest.engines.dsh, pkg.engines.dsh)
  assert.deepEqual(history, team.versions)
  assert.equal(read('package.json').version, pkg.version)
  const others = (data) => data.plugins.filter((p) => p.name !== pkg.name)
  assert.deepEqual(others(actual), others(index))
  update(sha)
  assert.throws(() => update(commit('different')), /Already published/)
  assert.deepEqual(read('index.json'), actual)

  const legacy = actual.plugins.find((p) => p.name === 'dsh-agent-bridge')
  legacy.versions[0].source.commit = sha
  write('index.json', actual)
  assert.throws(() => update(sha), /Bridge market pins/)
  assert.deepEqual(read('index.json'), actual)
  console.log('Team distribution, immutable market updates and legacy Git sources verified.')
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 4 })
}
