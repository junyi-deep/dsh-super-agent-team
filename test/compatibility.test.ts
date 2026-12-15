import semver from 'semver'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('the DSH install gate matches the SDK used to compile the plugin', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const tools = new URL(import.meta.resolve('@deepseek-ai/dsh-tools/package.json'))
  const { version } = JSON.parse(readFileSync(tools, 'utf8'))
  const satisfies = (v: string) => semver.satisfies(v, manifest.engines.dsh, { includePrerelease: true })
  for (const v of [version, '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0', '0.3.1'])
    assert.ok(satisfies(v), v)
  for (const v of ['0.2.9', '0.3.0-alpha.9', '0.4.0-alpha.1', '0.4.0', '1.0.0']) assert.ok(!satisfies(v), v)
  assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-typert-protocol'], manifest.engines.dsh)
  for (const section of ['dependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(manifest[section])) {
      if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(spec, version, `${section}.${name}`)
    }
  }
})

test('the runtime cannot pin a second Session class via the profile lock', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  for (const name of [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)]) {
    assert.doesNotMatch(
      name,
      /^@deepseek-ai\/dsh-(session|storage|llm|subagent)|^@zaimokuza\/dsh-acp-adapter$/,
    )
  }
  const adapter = JSON.parse(
    readFileSync(new URL(import.meta.resolve('@zaimokuza/dsh-acp-adapter/package.json')), 'utf8'),
  )
  assert.equal(pkg.devDependencies[adapter.name], adapter.version)
  for (const [name, spec] of Object.entries(adapter.dependencies)) assert.equal(pkg.dependencies[name], spec)
})
