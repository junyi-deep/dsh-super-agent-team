import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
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
