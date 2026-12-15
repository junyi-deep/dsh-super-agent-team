// pnpm can retain the previous profile's copy of dsh-session-store through
// the adapter's optional peers. Only DSH may supply the Session class. Keep
// the upstream directory layout for its workers, subprocesses and registry.
import assert from 'node:assert/strict'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const manifest = require.resolve('@zaimokuza/dsh-acp-adapter/package.json')
const root = dirname(manifest)
const { name, version, type, engines, license, dependencies } = require(manifest)
assert.equal(pkg.devDependencies[name], version)
for (const [key, spec] of Object.entries(dependencies)) assert.equal(pkg.dependencies[key], spec, key)
const dest = 'lib/acp'
await rm(dest, { recursive: true, force: true })
await mkdir(dest, { recursive: true })
for (const file of ['assets', 'LICENSE']) await cp(join(root, file), join(dest, file), { recursive: true })
await writeFile(
  join(dest, 'package.json'),
  JSON.stringify({ name, version, type, engines, license }, null, 2) + '\n',
)
await cp(join(root, 'lib'), join(dest, 'lib'), {
  recursive: true,
  filter: (file) =>
    !file.endsWith('.map') &&
    !['client.js', 'types', 'typert.remote-client.js'].some((entry) => file === join(root, 'lib', entry)),
})

const { buildCommandBridge } = await import('./acp-command-bridge.mjs')
await buildCommandBridge(root, dest)
const { buildStandalone } = await import('./build-standalone.mjs')
await buildStandalone(root, dest)
