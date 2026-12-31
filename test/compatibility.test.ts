import semver from 'semver'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const workspace = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const team = JSON.parse(readFileSync(new URL('../plugins/team/package.json', import.meta.url), 'utf8'))

test('the DSH install gate matches the SDK used to compile Team', () => {
  const tools = new URL(import.meta.resolve('@deepseek-ai/dsh-tools/package.json'))
  const { version } = JSON.parse(readFileSync(tools, 'utf8'))
  for (const pkg of [workspace, team]) {
    const satisfies = (v: string) => semver.satisfies(v, pkg.engines.dsh, { includePrerelease: true })
    for (const v of [version, '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1', '0.4.99'])
      assert.ok(satisfies(v), v)
    for (const v of ['0.3.9', '0.4.0-alpha.1', '0.5.0-rc.1', '0.5.0', '1.0.0']) assert.ok(!satisfies(v), v)
    assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-typert-protocol'], pkg.engines.dsh)
  }
  for (const section of ['dependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(workspace[section])) {
      if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(spec, version, `${section}.${name}`)
    }
  }
})

test('the runtime cannot pin a second Session class via the profile lock', () => {
  for (const pkg of [workspace, team]) {
    for (const name of [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)])
      assert.doesNotMatch(name, /^@deepseek-ai\/dsh-(session|storage|llm|subagent)/)
  }
})

test('Team builds and installs without the ACP adapter or the separate Bridge repository', () => {
  const bridgePackages = /@agentclientprotocol\/|dsh-agent-bridge|dsh-acp-adapter|pi-acp|sat-acp/
  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8')
  assert.doesNotMatch(lock, bridgePackages)
  assert.doesNotMatch(lock, /@openai\/codex@|@anthropic-ai\/claude-agent-sdk-(win32|darwin|linux)/)
  assert.deepEqual(workspace.dependencies, team.dependencies)
  for (const pkg of [workspace, team]) {
    const dependencies = [
      pkg.dependencies,
      pkg.devDependencies,
      pkg.peerDependencies,
      pkg.optionalDependencies,
    ]
    const config = JSON.stringify([...dependencies, pkg.scripts, pkg.imports, pkg.exports, pkg.dsh])
    assert.doesNotMatch(config, bridgePackages)
    assert.doesNotMatch(config, /build:bridge|build-bridges|build-adapter|\/acp\b/)
  }
})
