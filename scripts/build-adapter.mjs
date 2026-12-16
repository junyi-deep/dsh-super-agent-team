// pnpm can retain the previous profile's copy of dsh-session-store through
// the adapter's optional peers. Only DSH may supply the Session class. Keep
// the upstream directory layout for its workers, subprocesses and registry.
import assert from 'node:assert/strict'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { interruptedRecovery, reconnectInterrupted } from './acp-recovery.mjs'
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

// Only the bundled adapter owns these recovery controls. Keep this preamble
// out of the method shim for installations managed by a separate adapter.
const registry = join(dest, 'lib/host/composition/installed-profile-registry.js')
const source = await readFile(registry, 'utf8')
const anchor = 'let visibleState = fallback ?? (await sidecar.readRecoveryState(sessionId));'
assert.equal(source.split(anchor).length, 2, 'ACP recovery view changed')
await writeFile(
  registry,
  `const satProcessStarted = Date.now() - process.uptime() * 1000;
${interruptedRecovery.toString()}
` +
    source.replace(
      anchor,
      `${anchor}
                    if (fallback === undefined)
                        visibleState = await interruptedRecovery(sidecar, sessionId, visibleState, satProcessStarted);`,
    ),
)
const adapter = join(dest, 'lib/host/composition/profile-adapter.js')
const profile = await readFile(adapter, 'utf8')
const retry = 'const priorRecovery = await this.sidecar.readRecoveryState(sessionId);'
const restore = 'const result = await this.recoverEditedLaunch(sessionId, binding, profile, {'
assert.equal(profile.split(retry).length, 2)
assert.equal(profile.split(restore).length, 2)
await writeFile(
  adapter,
  `const satProcessStarted = Date.now() - process.uptime() * 1000;
${interruptedRecovery.toString()}
${reconnectInterrupted.toString()}
` +
    profile.replace(retry, retry.replace('const ', 'let ')).replace(
      restore,
      `priorRecovery = await reconnectInterrupted(this.sidecar, sessionId, priorRecovery, binding, satProcessStarted, () => {
                assertCurrent();
                this.recovery.assertHostIdle(sessionId, true);
            });
            ${restore}`,
    ),
)
