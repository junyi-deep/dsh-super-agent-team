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

test('Discover keeps the original Bridge pins and install paths after the Team split', () => {
  const read = (path: string) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
  const team = read('plugins/team/package.json')
  const url = gitMarketIndexSource(team.repository.replace(/^github:/, 'https://github.com/'))
  const index = parseMarketIndex(read('index.json'), url)
  const bridge = index.plugins.find((p) => p.name === 'dsh-agent-bridge')
  assert.ok(bridge)
  assert.deepEqual(
    bridge.versions.map((v) => {
      assert.equal(v.source.type, 'git')
      return [v.version, v.source.commit, v.engines.dsh]
    }),
    [
      ['0.2.0', 'c34e7e2851f94a12cac95c36ef7a40512ae3c182', '>=0.4.0-rc.1 <0.5.0-0'],
      ['0.1.1', '9f3509ffa25b8702e2fba179daf528b64b6a2f2c', '>=0.3.0-rc.1 <0.4.0-0'],
      ['0.1.0', 'b900089b5aad68259b358679980784c435e13e72', '>=0.3.0-rc.1 <0.4.0-0'],
    ],
  )
  const pins = new Set<string>()
  for (const [name, old, current, path] of [
    [team.name, '0.12.1', team.version, ''],
    [bridge.name, '0.1.1', '0.2.0', '&path:/agent-bridge'],
  ] as const) {
    const listing = index.plugins.find((p) => p.name === name)
    assert.ok(listing?.versions.length)
    const compatible = (host: string) =>
      listing.versions.find((v) => semver.satisfies(host, v.engines.dsh!, { includePrerelease: true }))
    assert.equal(compatible('0.3.0-rc.4')?.version, old)
    // A staged Team build can be newer than its last immutable market release.
    if (listing.versions[0]?.version === current) {
      if (name === team.name) assert.equal(listing.versions[0]?.engines.dsh, team.engines.dsh)
      for (const host of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.10'])
        assert.equal(compatible(host)?.version, current)
      assert.equal(compatible('0.5.0-rc.1'), undefined)
    }
    for (const release of listing.versions) {
      assert.equal(release.source.type, 'git')
      const sha = release.source.commit
      assert.match(sha, /^[a-f0-9]{40}$/)
      assert.ok(!pins.has(sha))
      pins.add(sha)
      assert.equal(marketInstallTarget(name, release).spec, url + '#' + sha + path)
    }
  }
})
