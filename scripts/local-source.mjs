// Tauri can retire file: dependencies as orphaned bundled presets at startup.
// Create immutable, offline Git sources from built runtime packages. Never
// commit to the source repository or include its settings, tests or worktree.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const [dir, selection] = process.argv.slice(2)
const ids = ['team', 'agent-bridge']
if (!dir || (selection && !ids.includes(selection)))
  throw Error('Usage: node scripts/local-source.mjs <new permanent directory> [team|agent-bridge]')
const base = resolve(dir)
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const prepared = (selection ? [selection] : ids).map((id) => {
  const root = resolve('dist', id)
  const pkg = read(join(root, 'package.json'))
  assert.deepEqual(pkg, read(join('plugins', id, 'package.json')))
  assert.equal(pkg.name, id === 'team' ? 'dsh-super-agent-team' : 'dsh-agent-bridge')
  assert(!pkg.scripts)
  return { root, pkg }
})
mkdirSync(base, { mode: 0o700 })
for (const { root, pkg } of prepared) {
  const cwd = join(base, pkg.name)
  mkdirSync(cwd, { mode: 0o700 })
  for (const file of ['package.json', ...pkg.files]) {
    assert(!file.includes('/') && !file.includes('\\') && !file.startsWith('.'))
    cpSync(join(root, file), join(cwd, file), { recursive: true, errorOnExist: true, force: false })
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
}
