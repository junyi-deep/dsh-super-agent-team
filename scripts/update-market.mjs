// Publish metadata only after the runtime tree has its own immutable commit.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import { gitMarketIndexSource } from '@deepseek-ai/dsh-plugin-market-index/source'

const commit = process.argv[2]
if (!/^[a-f0-9]{40}$/.test(commit ?? '')) throw Error('Usage: pnpm market:update <full dist commit SHA>')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const pkg = JSON.parse(git('show', commit + ':package.json'))
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const index = JSON.parse(readFileSync('index.json', 'utf8'))
const plugin = index.plugins.find((p) => p.name === manifest.name)
if (
  !plugin ||
  pkg.name !== manifest.name ||
  pkg.version !== manifest.version ||
  pkg.engines.dsh !== manifest.engines.dsh
)
  throw Error('The dist package must match the source name, version and DSH requirement')
for (const file of [pkg.dsh.bundle.patch, pkg.exports['.'], pkg.exports['./client']]) {
  const path = file.replace(/^\.\//, '')
  if (!(Number(git('cat-file', '-s', commit + ':' + path)) > 0)) throw Error('Missing runtime file: ' + path)
}
const url = manifest.repository.replace(/^github:/, 'https://github.com/')
const previous = plugin.versions.find((v) => v.version === pkg.version)
if (previous && previous.source.commit !== commit)
  throw Error('Already published. Bump package.json version first.')
const version = {
  version: pkg.version,
  publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
  source: { type: 'git', url, commit },
  engines: { dsh: pkg.engines.dsh },
}
if (!previous) plugin.versions.unshift(version)
parseMarketIndex(index, gitMarketIndexSource(url))
writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
console.log(pkg.version, marketInstallTarget(pkg.name, version).spec)
