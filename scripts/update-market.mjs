// Validate the actual prebuilt tree before publishing a new immutable Team pin.
import assert from 'node:assert/strict'
import semver from 'semver'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import { checkFiles, readManifest, teamArgs } from './team.mjs'
import { checkMarket, url } from './market.mjs'

const commit = teamArgs('<full dist commit SHA>')
if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('Expected a full dist commit SHA')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const pkg = readManifest()
assert.equal(git('cat-file', '-t', commit), 'commit')
assert.deepEqual(JSON.parse(git('show', commit + ':package.json')), pkg, 'Rebuild Team before publishing')
const files = git('ls-tree', '-rl', commit)
  .split('\n')
  .map((line) => {
    const [info, file] = line.split('\t')
    assert.match(info, /^100(?:644|755) blob \w+ +[1-9]\d*$/, 'Expected a nonempty runtime file: ' + file)
    return file
  })
checkFiles(pkg, files)

const index = JSON.parse(readFileSync('index.json', 'utf8'))
checkMarket(index)
const plugin = index.plugins.find((p) => p.name === pkg.name)
const previous = plugin.versions.find((v) => v.version === pkg.version)
if (previous && previous.source.commit !== commit)
  throw Error('Already published. Bump the Team version first.')
if (!previous) {
  if (!semver.gt(pkg.version, plugin.versions[0].version)) throw Error('Version must increase')
  plugin.versions.unshift({
    version: pkg.version,
    publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
    source: { type: 'git', url, commit },
    engines: { dsh: pkg.engines.dsh },
  })
  plugin.description = {
    zh: '在 DSH 原生会话中编排团队、任务、协作与验收。外部内核可选装 Agent Bridge。',
    en: pkg.description,
  }
  checkMarket(index)
  // The private build workspace tracks the Team market pin.
  const workspace = JSON.parse(readFileSync('package.json', 'utf8'))
  workspace.version = pkg.version
  writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
  writeFileSync('package.json', JSON.stringify(workspace, null, 2) + '\n')
}
console.log(pkg.name, pkg.version, marketInstallTarget(pkg.name, previous ?? plugin.versions[0]).spec)
