import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('the DSH install gate matches the SDK used to compile the plugin', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const tools = new URL(import.meta.resolve('@deepseek-ai/dsh-tools/package.json'))
  const { version } = JSON.parse(readFileSync(tools, 'utf8'))
  assert.equal(manifest.engines.dsh, version, 'engines.dsh')
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    for (const [name, spec] of Object.entries(manifest[section])) {
      if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(spec, version, `${section}.${name}`)
    }
  }
})
