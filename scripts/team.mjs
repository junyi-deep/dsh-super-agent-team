import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'

export const teamName = 'dsh-super-agent-team'
export const repository = 'junyi-deep/dsh-super-agent-team'
export const runtime = 'dist/team'
export const docs = [
  'docs/migration.md',
  'docs/desk.md',
  'docs/team-extension.md',
  'docs/projects.md',
  'docs/task-structure.md',
  'docs/workflows.md',
  'docs/parallel.md',
]

// Keep the original optional "team" argument. Reject retired or extra
// selectors before running any command that can create or update files.
export function teamArgs(required) {
  const args = process.argv.slice(2)
  const value = required && args.shift()
  if ((required && !value) || args.length > 1 || (args.length && args[0] !== 'team'))
    throw Error(
      'Usage: node scripts/' + basename(process.argv[1]) + (required ? ' ' + required : '') + ' [team]',
    )
  return value
}

export function readManifest() {
  const pkg = JSON.parse(readFileSync('plugins/team/package.json', 'utf8'))
  assert.equal(pkg.name, teamName)
  assert.equal(pkg.repository, 'github:' + repository)
  assert(!pkg.scripts && !pkg.devDependencies && !pkg.imports)
  assert.deepEqual(Object.keys(pkg.dependencies), ['zod'])
  return pkg
}

// Both the local build and the immutable Git tree must contain just the
// Team runtime. In particular, never ship a stale copy of a previous build.
export function checkFiles(pkg, files) {
  const expected = [
    'LICENSE',
    'NOTICE',
    'README.md',
    ...docs,
    pkg.dsh.bundle.patch,
    ...Object.values(pkg.exports),
  ]
  assert.deepEqual(files.sort(), expected.map((path) => path.replace(/^\.\//, '')).sort())
}

export function checkBuild() {
  const pkg = readManifest()
  assert.deepEqual(JSON.parse(readFileSync(join(runtime, 'package.json'), 'utf8')), pkg, 'Rebuild Team first')
  const files = []
  for (const entry of readdirSync(runtime, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isDirectory()) continue
    assert(entry.isFile() && statSync(path).size > 0, 'Expected a nonempty runtime file: ' + path)
    files.push(relative(runtime, path).split(sep).join('/'))
  }
  checkFiles(pkg, files)
  return pkg
}
