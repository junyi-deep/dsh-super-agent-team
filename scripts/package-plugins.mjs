// Emit independent, script-free DSH packages. A distribution is always created
// from a fresh, explicit file list, never by copying the development tree.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isBuiltin } from 'node:module'

const root = fileURLToPath(new URL('..', import.meta.url))
const selection = process.argv[2]
const plugins = ['team', 'agent-bridge']
if (selection && !plugins.includes(selection)) throw Error('Expected team or agent-bridge')
for (const id of selection ? [selection] : plugins) {
  const bridge = id === 'agent-bridge'
  const dir = join(root, 'plugins', id)
  const out = join(root, 'dist', id)
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
  const entries = bridge
    ? ['host/bridge', 'host/acp', 'host/acp-run', 'host/legacy-preset']
    : ['host/index', 'shared/intake']
  await rm(out, { recursive: true, force: true })
  await mkdir(join(out, 'lib'), { recursive: true })
  for (const file of ['README.md', 'icon.svg', 'cordis.patch.yml']) await cp(join(dir, file), join(out, file))
  for (const file of [
    'LICENSE',
    'NOTICE',
    'docs/migration.md',
    ...(bridge
      ? ['docs/live-sessions.md']
      : [
          'docs/desk.md',
          'docs/team-extension.md',
          'docs/projects.md',
          'docs/task-structure.md',
          'docs/workflows.md',
          'docs/parallel.md',
        ]),
  ])
    await cp(join(root, file), join(out, file))
  await writeFile(join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
  await cp(join(root, 'lib', bridge ? 'bridge-client.js' : 'client.js'), join(out, 'lib/client.js'))
  if (bridge) await cp(join(root, 'scripts/migrate-bridge.mjs'), join(out, 'lib/migrate-bridge.mjs'))
  if (!bridge)
    await cp(join(root, 'src/shared/team-extension.ts'), join(out, 'lib/shared/team-extension.d.ts'))
  if (bridge)
    for (const dir of ['acp', 'bridges'])
      await cp(join(root, 'lib', dir), join(out, 'lib', dir), { recursive: true })
  // Bundle only relative modules. DSH owns the Cordis, Session and schema
  // identities. Keep the adapter's package imports and worker URLs intact.
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: entries.map((f) => 'src/' + f + '.ts'),
    outbase: 'src',
    outdir: join(out, 'lib'),
    platform: 'node',
    target: 'node24',
    format: 'esm',
    bundle: true,
    packages: 'external',
    external: ['#sat-acp*'],
    metafile: true,
    legalComments: 'eof',
  })
  const forbidden = bridge
    ? /^src\/host\/(?:index|board|engine|desk|intake|formation|chat|planning|parallel|workflow|projects|missions)\.ts$/
    : /^src\/host\/(?:bridge|bridge-capabilities|acp|acp-defaults|acp-run|local-agents|history|threads|standalone|projection|local-commands|claude-usage)\.ts$/
  for (const file of Object.keys(metafile.inputs))
    assert(!forbidden.test(file), pkg.name + ' accidentally includes ' + file)
  for (const entry of Object.values(metafile.outputs))
    for (const { path, external } of entry.imports) {
      if (!external || isBuiltin(path) || path.startsWith('@deepseek-ai/')) continue
      assert(
        pkg.imports?.[path] ||
          Object.keys(pkg.dependencies).some((d) => path === d || path.startsWith(d + '/')),
        'Unresolved runtime dependency ' + path + ' in ' + pkg.name,
      )
    }
  for (const file of [
    pkg.dsh.bundle.patch,
    ...Object.values(pkg.exports),
    ...Object.values(pkg.imports ?? {}),
  ])
    assert((await readFile(join(out, file))).length, file)
  console.log(pkg.name, pkg.version, '→ dist/' + id)
}
