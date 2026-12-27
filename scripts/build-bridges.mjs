// Build the JS adapters once. Consumers of the Git dist have no dependency
// on the upstream npm packages that install a second platform-specific CLI.
import assert from 'node:assert/strict'
import { clarifyClaudeError } from './claude-api-error.mjs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { advertiseAtomicSteering } from './acp-runtime-bridge.mjs'
import { installBridgeResources } from './acp-resources.mjs'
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
    await writeFile(outfile, advertiseAtomicSteering(await readFile(entry, 'utf8')))
    continue
  }
  const sdk = createRequire(manifest).resolve('@anthropic-ai/claude-agent-sdk')
  await copyFile(join(dirname(sdk), 'LICENSE.md'), join(dest, 'claude-agent-sdk.LICENSE.md'))
  const errorBoundaries = new Set()
  await build({
    entryPoints: [entry],
    plugins: [
      {
        name: 'claude-api-errors',
        setup(builder) {
          builder.onLoad(
            { filter: /[\\/]dist[\\/](v1[\\/]acp-agent|v2[\\/]session)\.js$/ },
            async ({ path }) => {
              const upstream = await readFile(path, 'utf8')
              const source = path.endsWith('acp-agent.js') ? advertiseAtomicSteering(upstream) : upstream
              errorBoundaries.add(path)
              const [before, after] = path.endsWith('acp-agent.js')
                ? [
                    'const { value: message, done } = raced.result;',
                    'const { done } = raced.result; const message = clarifyClaudeError(raced.result.value);',
                  ]
                : ['await this.handle(message);', 'await this.handle(clarifyClaudeError(message));']
              assert.equal(source.split(before).length, 2, 'Claude SDK error boundary changed')
              return { contents: clarifyClaudeError.toString() + '\n' + source.replace(before, after) }
            },
          )
        },
      },
    ],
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
  assert.equal(errorBoundaries.size, 2, 'Missing Claude SDK error boundary')
}
await installBridgeResources(dest)
