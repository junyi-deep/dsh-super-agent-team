// pnpm can retain the previous profile's copy of dsh-session-store through
// the adapter's optional peers. Only DSH may supply the Session class. Keep
// the upstream directory layout for its workers, subprocesses and registry.
import assert from 'node:assert/strict'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import {
  interruptedRecovery,
  reconnectInterrupted,
  codexRestoreIssue,
  codexRestoreMessage,
} from './acp-recovery.mjs'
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
const { buildMcpBridge } = await import('./acp-mcp-bridge.mjs')
await buildMcpBridge(root, dest)
const { buildStandalone } = await import('./build-standalone.mjs')
await buildStandalone(root, dest)

// Only the bundled adapter owns these recovery controls. Keep this preamble
// out of the method shim for installations managed by a separate adapter.
const registry = join(dest, 'lib/host/composition/installed-profile-registry.js')
function insert(text, anchor, replacement) {
  assert.equal(text.split(anchor).length, 2, 'Unexpected ACP adapter binding: ' + anchor)
  return text.replace(anchor, replacement)
}
// Codex refuses concurrent writers and provider changes on the original
// thread. Preserve the binding and present a precise setup error. Do not
// reinterpret a later prompt error, retry a turn, or rebind a blank thread.
const connection = join(dest, 'lib/protocol/v1/connection.js')
await writeFile(
  connection,
  insert(
    await readFile(connection, 'utf8'),
    'export function isRetryableAcpSessionLock(error) {',
    `$&
    if (error instanceof acp.RequestError && error.code === -32600 && error.data?.reason === 'thread_active_writer')
        return true;`,
  ),
)
const recoveryFile = join(dirname(registry), 'profile-recovery.js')
const recoverySource = insert(
  await readFile(recoveryFile, 'utf8'),
  'export function retryableRestoreMessage(error, locale, unsent) {',
  `$&
    if (error instanceof AcpClientError && error.cause instanceof RequestError) {
        const hint = codexRestoreMessage(error.cause, locale, unsent);
        if (hint) return hint;
    }`,
)
await writeFile(
  recoveryFile,
  codexRestoreIssue.toString() + '\n' + codexRestoreMessage.toString() + '\n' + recoverySource,
)
await cp('scripts/claude-settings.mjs', join(dirname(registry), 'claude-settings.mjs'))
let source = "import { ClaudeSettings } from './claude-settings.mjs';\n" + (await readFile(registry, 'utf8'))
source = insert(
  source,
  'profileAdapters.set(id, routeAdapter);',
  `$&
                    if (localExecution && config.args?.[1] === 'claude-agent-acp') {
                        routeAdapter.satSettings = new ClaudeSettings(routeAdapter,
                            route => ctx.emit('llm/models-updated', route),
                            message => ctx.logger.warn(message));
                        routeAdapter.satSettings.start();
                    }`,
)
source = insert(
  source,
  "ctx.on('session/event', (session, event) => {",
  `$&
        if (event.type === 'turn/start')
            for (const adapter of profileAdapters.values()) adapter.satSettings?.begin(session.id);`,
)
const controls = join(dirname(registry), 'session-controls.js')
const mode = insert(
  await readFile(controls, 'utf8'),
  'markConfirmedUserModeForRestore(sessionId, runtime) {\n        if (runtime.cancelledSessionRefreshPending !== true)',
  'markConfirmedUserModeForRestore(sessionId, runtime, settingsChanged = false) {\n        if (!settingsChanged && runtime.cancelledSessionRefreshPending !== true)',
)
await writeFile(
  controls,
  insert(
    mode,
    'selection.agentSessionId !== runtime.cancelledSessionRefreshBindingId',
    'selection.agentSessionId !== (settingsChanged ? runtime.acpSessionId : runtime.cancelledSessionRefreshBindingId)',
  ),
)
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
let profile = await readFile(adapter, 'utf8')
// The retry action crosses a separate RPC boundary. Store only our static
// hint on the recovery record, never a provider error or executable path.
for (const [stage, receiver] of [
  ['retry', 'this'],
  ['session restore', 'self'],
]) {
  const marker = 'const detail = `ACP ' + stage + ' failed:'
  profile = insert(
    profile,
    marker,
    'const detail = (codexRestoreIssue(error?.cause) && retryableRestoreMessage(error, hostLocale(' +
      receiver +
      '.hostRoot), false)) ?? `ACP ' +
      stage +
      ' failed:',
  )
}
profile = insert(
  profile,
  "code: recovery.kind === 'session-lost' ? recovery.code : 'ACP_RETRY_FAILED',",
  "code: recovery.kind === 'session-lost' ? recovery.code : codexRestoreIssue(error?.cause) ?? 'ACP_RETRY_FAILED',",
)
const remoteErrors = join(dest, 'lib/remote/errors.js')
await writeFile(
  remoteErrors,
  insert(
    await readFile(remoteErrors, 'utf8'),
    "if (error instanceof LlmError && error.code === 'ACP_SESSION_CWD_UNAVAILABLE')",
    `if (error instanceof LlmError && (error.code === 'ACP_CODEX_SESSION_IN_USE' || error.code === 'ACP_CODEX_PROVIDER_CHANGED'))
            throw acpRemoteFailure('resume-conflict', error.message, error);
        $&`,
  ),
)
profile = insert(profile, 'async closeOwnedResources() {', '$&\n        this.satSettings?.close();')
profile = insert(
  profile,
  'async prepareCall(provider, model, signal) {',
  '$&\n        this.satSettings?.scan();',
)
profile = insert(
  profile,
  'const runtimeKey = `${sessionKey}:${generation.id}`;',
  `$&
            if (self.satSettings && admissionProof && self.runtimes.has(runtimeKey))
                await self.satSettings.beforeUse(sessionKey, self.runtimes.get(runtimeKey), admissionProof);`,
)
profile = insert(
  profile,
  'await this.recovery.restoreBinding(sessionId, runtime, binding, signal, { requireFreshConfig: true });',
  `if (this.satSettings) {
                    this.satSettings.scan();
                    await this.satSettings.beforeUse(sessionId, runtime);
                    await assertRuntime();
                }
                $&`,
)
profile = insert(
  profile,
  'code: auth ? error.code : recovery.code,',
  'code: auth ? error.code : codexRestoreIssue(error.cause) ?? recovery.code,',
)
const retry = 'const priorRecovery = await this.sidecar.readRecoveryState(sessionId);'
const restore = 'const result = await this.recoverEditedLaunch(sessionId, binding, profile, {'
assert.equal(profile.split(retry).length, 2)
assert.equal(profile.split(restore).length, 2)
await writeFile(
  adapter,
  `const satProcessStarted = Date.now() - process.uptime() * 1000;
${interruptedRecovery.toString()}
${reconnectInterrupted.toString()}
${codexRestoreIssue.toString()}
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

import { installResourceCapture } from './acp-resources.mjs'
await installResourceCapture(dest)

const { patchNativeHistory } = await import('./acp-native.mjs')
await writeFile(adapter, patchNativeHistory(await readFile(adapter, 'utf8')))
const { buildChildSessions } = await import('./build-child-sessions.mjs')
await buildChildSessions(dest)
const { buildRuntimeBridge } = await import('./acp-runtime-bridge.mjs')
await buildRuntimeBridge(dest)
