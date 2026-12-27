// Retain Team's original root install target. Bridge has a separate git
// distribution branch and subdirectory for unambiguous market identity.
import { cp, mkdir, readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
const id = process.argv[3] ?? 'team'
if (!process.argv[2] || !['team', 'agent-bridge'].includes(id))
  throw Error('Usage: node scripts/export-dist.mjs <empty output directory> [team|agent-bridge]')
const dest = resolve(process.argv[2])
await mkdir(dest, { recursive: true })
if ((await readdir(dest)).length) throw Error('Output must be empty')
const runtime = join(root, 'dist', id)
const manifest = await readFile(join(root, 'plugins', id, 'package.json'), 'utf8')
if ((await readFile(join(runtime, 'package.json'), 'utf8')) !== manifest)
  throw Error('Rebuild ' + id + ' before exporting')
await cp(runtime, id === 'team' ? dest : join(dest, id), { recursive: true })
