// Emit a script-free Team package from an explicit list, never the source tree.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isBuiltin } from 'node:module'
import { checkBuild, docs, readManifest, runtime, teamArgs } from './team.mjs'

teamArgs()
const pkg = readManifest()
await rm(runtime, { recursive: true, force: true })
await mkdir(join(runtime, 'lib'), { recursive: true })
for (const file of ['README.md', 'icon.svg', 'cordis.patch.yml'])
  await cp(join('plugins/team', file), join(runtime, file))
for (const file of ['LICENSE', 'NOTICE', ...docs]) await cp(file, join(runtime, file))
await writeFile(join(runtime, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
await cp('lib/client.js', join(runtime, 'lib/client.js'))
await cp('src/shared/team-extension.ts', join(runtime, 'lib/shared/team-extension.d.ts'))

// Bundle relative modules only. DSH owns Cordis, Session and schema identities.
const { metafile } = await build({
  entryPoints: ['src/host/index.ts', 'src/shared/intake.ts'],
  outbase: 'src',
  outdir: join(runtime, 'lib'),
  platform: 'node',
  target: 'node24',
  format: 'esm',
  bundle: true,
  packages: 'external',
  metafile: true,
  legalComments: 'eof',
})
for (const output of Object.values(metafile.outputs))
  for (const { path, external } of output.imports) {
    if (!external || isBuiltin(path) || path.startsWith('@deepseek-ai/')) continue
    assert(
      Object.keys(pkg.dependencies).some((d) => path === d || path.startsWith(d + '/')),
      'Unresolved runtime dependency ' + path + ' in ' + pkg.name,
    )
  }
checkBuild()
console.log(pkg.name, pkg.version, '→', runtime)
