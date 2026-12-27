// Validate the actual prebuilt tree before publishing a new immutable market pin.
import semver from 'semver'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import { gitMarketIndexSource } from '@deepseek-ai/dsh-plugin-market-index/source'

const commit = process.argv[2]
const id = process.argv[3] ?? 'team'
if (!/^[a-f0-9]{40}$/.test(commit ?? '') || !['team', 'agent-bridge'].includes(id))
  throw Error('Usage: pnpm market:update <full dist commit SHA> [team|agent-bridge]')
const bridge = id === 'agent-bridge'
const prefix = bridge ? id + '/' : ''
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const pkg = JSON.parse(git('show', commit + ':' + prefix + 'package.json'))
const manifest = JSON.parse(readFileSync('plugins/' + id + '/package.json', 'utf8'))
const index = JSON.parse(readFileSync('index.json', 'utf8'))
const url = manifest.repository.replace(/^github:/, 'https://github.com/')
const plugin = index.plugins.find((p) => p.name === manifest.name) ?? {
  name: manifest.name,
  title: bridge ? 'Agent Bridge' : 'Super Agent Team',
  author: 'junyi-deep',
  homepage: url,
  repository: { url },
  versions: [],
}
if (JSON.stringify(pkg) !== JSON.stringify(manifest))
  throw Error('Rebuild the selected package. The dist manifest must exactly match the source.')
for (const file of [
  pkg.dsh.bundle.patch,
  ...Object.values(pkg.exports),
  ...Object.values(pkg.imports ?? {}),
]) {
  const path = file.replace(/^\.\//, '')
  if (!(Number(git('cat-file', '-s', commit + ':' + prefix + path)) > 0))
    throw Error('Missing runtime file: ' + path)
}
const previous = plugin.versions.find((v) => v.version === pkg.version)
if (previous && previous.source.commit !== commit)
  throw Error('Already published. Bump the selected plugin version first.')
if (!previous && plugin.versions.length && !semver.gt(pkg.version, plugin.versions[0].version))
  throw Error('Version must increase')
const version = {
  version: pkg.version,
  publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
  source: { type: 'git', url, commit, ...(bridge ? { path: id } : {}) },
  engines: { dsh: pkg.engines.dsh },
}
plugin.description = {
  zh: bridge
    ? '在 DSH 原生会话中使用 Claude Code、Codex、OpenCode 和 Pi。'
    : '在 DSH 原生会话中编排团队、任务、协作与验收。外部内核可选装 Agent Bridge。',
  en: pkg.description,
}
if (!previous) plugin.versions.unshift(version)
if (!index.plugins.includes(plugin)) index.plugins.push(plugin)
parseMarketIndex(index, gitMarketIndexSource(url))
writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
// Root is the private build workspace. Its version tracks the Team market pin.
if (!bridge && !previous) {
  const workspace = JSON.parse(readFileSync('package.json', 'utf8'))
  workspace.version = pkg.version
  writeFileSync('package.json', JSON.stringify(workspace, null, 2) + '\n')
}
console.log(pkg.name, pkg.version, marketInstallTarget(pkg.name, version).spec)
