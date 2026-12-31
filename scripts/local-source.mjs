// Tauri can retire file: dependencies as orphaned bundled presets at startup.
// Create immutable, offline Git sources from the built Team runtime. Never
// commit to the source repository or include its settings, tests or worktree.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { checkBuild, runtime, teamArgs } from './team.mjs'

const base = resolve(teamArgs('<new permanent directory>'))
const pkg = checkBuild()
mkdirSync(base, { mode: 0o700 })
const cwd = join(base, pkg.name)
mkdirSync(cwd, { mode: 0o700 })
for (const file of ['package.json', ...pkg.files]) {
  assert(!file.includes('/') && !file.includes('\\') && !file.startsWith('.'))
  cpSync(join(runtime, file), join(cwd, file), { recursive: true, errorOnExist: true, force: false })
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
const git = (...args) =>
  execFileSync(
    'git',
    [
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.hooksPath=.no-hooks',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'user.name=DSH local build',
      '-c',
      'user.email=local@localhost',
      ...args,
    ],
    { cwd, env, encoding: 'utf8' },
  ).trim()
git('init', '-q')
git('add', '-f', '--', '.')
git('commit', '-q', '-m', pkg.name + ' ' + pkg.version)
console.log(pkg.name + '@git+' + pathToFileURL(cwd).href + '#' + git('rev-parse', 'HEAD'))
