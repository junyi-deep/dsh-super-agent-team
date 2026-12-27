// Exercise each real distribution in an isolated local Git repository. The
// public market is left at the currently published versions for local builds.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { marketInstallTarget, parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'
import { gitMarketIndexSource } from '@deepseek-ai/dsh-plugin-market-index/source'
const cwd = mkdtempSync(join(tmpdir(), 'sat-release-check-'))
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const scripts = (name) => resolve('scripts', name + '.mjs')
try {
  git('init', '-q')
  for (const name of ['index.json', 'plugins', 'package.json'])
    cpSync(name, join(cwd, name), { recursive: true })
  let last
  for (const id of ['team', 'agent-bridge']) {
    const pkg = read('plugins/' + id + '/package.json')
    const out = join(cwd, 'runtime-' + id)
    execFileSync(process.execPath, [scripts('export-dist'), out, id])
    git('read-tree', '--empty')
    git('--work-tree=' + out, 'add', '--force', '--all', '--', '.')
    const tree = git('write-tree')
    const sha = git(
      '-c',
      'user.name=CI',
      '-c',
      'user.email=ci@example.invalid',
      'commit-tree',
      tree,
      '-m',
      'local-only',
    )
    const url = pkg.repository.replace(/^github:/, 'https://github.com/')
    const prev = read(join(cwd, 'index.json')).plugins.find((p) => p.name === pkg.name)?.versions[0]
    if (prev?.version === pkg.version) {
      assert.equal(
        git('show', sha + ':' + (id === 'team' ? '' : 'agent-bridge/') + 'package.json').trim(),
        JSON.stringify(pkg, null, 2),
      )
      continue
    }
    execFileSync(process.execPath, [scripts('update-market'), sha, id], { cwd })
    const actual = read(join(cwd, 'index.json'))
    const index = parseMarketIndex(actual, gitMarketIndexSource(url))
    const entry = index.plugins.find((p) => p.name === pkg.name)
    assert.equal(entry.versions[0].version, pkg.version)
    assert.equal(entry.versions[0].source.commit, sha)
    if (last) assert.deepEqual(actual.plugins[0], last)
    last = actual.plugins[0]
    const expected = gitMarketIndexSource(url) + '#' + sha + (id === 'team' ? '' : '&path:/agent-bridge')
    assert.equal(marketInstallTarget(pkg.name, entry.versions[0]).spec, expected)
    const other = git(
      '-c',
      'user.name=CI',
      '-c',
      'user.email=ci@example.invalid',
      'commit-tree',
      tree,
      '-m',
      'different',
    )
    assert.throws(
      () => execFileSync(process.execPath, [scripts('update-market'), other, id], { cwd, stdio: 'pipe' }),
      /Already published/,
    )
  }
  console.log('Local Git distribution export and independent market target checks passed.')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
