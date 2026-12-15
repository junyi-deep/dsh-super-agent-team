// Build the JS adapters once. Consumers of the Git dist have no dependency
// on the upstream npm packages that install a second platform-specific CLI.
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const dest = 'lib/bridges'
await mkdir(dest, { recursive: true })
for (const name of ['codex-acp', 'claude-agent-acp']) {
  const manifest = require.resolve('@agentclientprotocol/' + name + '/package.json')
  const root = dirname(manifest)
  const entry = join(root, require(manifest).bin[name])
  await copyFile(join(root, 'LICENSE'), join(dest, name + '.LICENSE'))
  const outfile = join(dest, name + '.js')
  if (name === 'codex-acp') {
    // Already a standalone ESM bundle when CODEX_PATH is supplied.
    await copyFile(entry, outfile)
    continue
  }
  const sdk = createRequire(manifest).resolve('@anthropic-ai/claude-agent-sdk')
  await copyFile(join(dirname(sdk), 'LICENSE.md'), join(dest, 'claude-agent-sdk.LICENSE.md'))
  await build({
    entryPoints: [entry],
    outfile,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    bundle: true,
    legalComments: 'eof',
    banner: {
      js: "import {createRequire as createBridgeRequire} from 'node:module'; const require = createBridgeRequire(import.meta.url);",
    },
  })
}
