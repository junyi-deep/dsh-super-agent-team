import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import semver from 'semver'
import { marketInstallTarget, parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'
import { gitMarketIndexSource, parseGitMarketIndexSource } from '@deepseek-ai/dsh-plugin-market-index/source'

test('DSH Discover resolves the repository root to a compatible, commit-pinned release', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const repo = pkg.repository.replace(/^github:/, 'https://github.com/')
  const url = gitMarketIndexSource(repo)
  const source = parseGitMarketIndexSource(url)
  assert.equal(source.path, 'index.json')
  const file = readFileSync(new URL('../' + source.path, import.meta.url), 'utf8')
  const index = parseMarketIndex(JSON.parse(file), url)
  const plugin = index.plugins.find((p) => p.name === pkg.name)
  assert.ok(plugin)
  assert.equal(plugin.versions[0]?.version, pkg.version)
  assert.equal(plugin.versions[0]?.engines.dsh, pkg.engines.dsh)
  const commits = new Set<string>()
  for (const version of plugin.versions) {
    assert.ok(version.engines.dsh)
    assert.equal(version.source.type, 'git')
    const { commit } = version.source
    assert.equal(marketInstallTarget(plugin.name, version).spec, url + '#' + commit)
    assert.ok(!commits.has(commit), 'each version must point to a distinct runtime commit')
    commits.add(commit)
  }
})

test('Discover keeps each plugin on its own version history and install path', () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
  const url = gitMarketIndexSource(read('package.json').repository.replace(/^github:/, 'https://github.com/'))
  const index = parseMarketIndex(read('index.json'), url)
  const pins = new Set<string>()
  for (const id of ['team', 'agent-bridge']) {
    const pkg = read('plugins/' + id + '/package.json')
    const listing = index.plugins.find((p) => p.name === pkg.name)
    assert.ok(listing?.versions.length)
    const compatible = (host: string) =>
      listing.versions.find((v) => semver.satisfies(host, v.engines.dsh!, { includePrerelease: true }))
    const old = id === 'team' ? '0.12.1' : '0.1.1'
    assert.equal(compatible('0.3.0-rc.4')?.version, old)
    if (listing.versions[0]?.version === pkg.version) {
      assert.equal(listing.versions[0]?.engines.dsh, pkg.engines.dsh)
      for (const host of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.10'])
        assert.equal(compatible(host)?.version, pkg.version)
      assert.equal(compatible('0.5.0-rc.1'), undefined)
    }
    const path = id === 'agent-bridge' ? '&path:/agent-bridge' : ''
    for (const release of listing.versions) {
      assert.equal(release.source.type, 'git')
      const sha = release.source.commit
      assert.match(sha, /^[a-f0-9]{40}$/)
      assert.ok(!pins.has(sha))
      pins.add(sha)
      assert.equal(marketInstallTarget(pkg.name, release).spec, url + '#' + sha + path)
    }
  }
})
