import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, realpath, writeFile, readFile, rm, symlink, unlink } from 'node:fs/promises'
import {
  addTree,
  reviewTree,
  applyChanges,
  checkFiles,
  clean,
  removeTree,
  head,
  removable,
} from '../src/host/parallel-git.ts'

function git(path: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: path,
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k))),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  })
}
test('isolated tree compares staged, unstaged and new text without rewriting the index', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sat-compare-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'repo')
  const work = join(root, 'candidate')
  git(root, 'init', '--quiet', path)
  for (const file of ['alpha', 'beta', 'delete']) await writeFile(join(path, file), 'base\n')
  git(path, 'add', '.')
  git(path, '-c', 'user.email=test@example.com', '-c', 'user.name=test', 'commit', '--quiet', '-m', 'base')
  const base = await head(path)
  const repo = { workspace: 'w', path, folder: '', base }
  await addTree(work, repo)
  await writeFile(join(work, 'alpha'), 'staged\n')
  git(work, 'add', 'alpha')
  await writeFile(join(work, 'beta'), 'edited\n')
  await writeFile(join(work, '新 文件 +'), 'added\n')
  await unlink(join(work, 'delete'))
  const { changes } = await reviewTree(work, repo)
  assert.deepEqual(changes.map((c) => c.file).sort(), ['alpha', 'beta', 'delete', '新 文件 +'])
  assert.deepEqual(
    changes.map((c) => c.blocked),
    ['', '', '', ''],
  )
  assert.equal(git(work, 'diff', '--cached', '--name-only'), 'alpha\n')
  await assert.rejects(removable(work, repo), /暂存/)
  await clean(path)
  const selected = changes.filter((c) => c.file !== 'beta')
  const patch = selected.map((c) => c.patch).join('')
  await applyChanges(path, patch, false, () => checkFiles(path, base, selected, 'before'))
  assert.equal(await readFile(join(path, 'alpha'), 'utf8'), 'staged\n')
  assert.equal(await readFile(join(path, 'beta'), 'utf8'), 'base\n')
  assert.equal(await readFile(join(path, '新 文件 +'), 'utf8'), 'added\n')
  await assert.rejects(readFile(join(path, 'delete')), /ENOENT/)
  await assert.rejects(clean(path), /尚未提交/)
  await applyChanges(path, patch, true, () => checkFiles(path, base, selected, 'after'))
  await clean(path)
  git(work, 'restore', '--staged', 'alpha')
  const previous = await removable(work, repo)
  await writeFile(join(work, 'alpha'), 'different\n')
  await assert.rejects(removeTree(work, repo, previous.version), /变动/)
  await removeTree(work, repo, (await removable(work, repo)).version)
  await assert.rejects(readFile(join(work, '.git')), /ENOENT/)
})
test('symlinks, binaries, secret files and edits hidden by assume-unchanged cannot be adopted', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sat-compare-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'repo'),
    work = join(root, 'work')
  git(root, 'init', '--quiet', path)
  await writeFile(join(path, 'base'), 'hello\n')
  git(path, 'add', '.')
  git(path, '-c', 'user.email=test@example.com', '-c', 'user.name=test', 'commit', '--quiet', '-m', 'base')
  const base = await head(path)
  const repo = { workspace: 'w', path, folder: '', base }
  await addTree(work, repo)
  await writeFile(join(work, 'base'), 'changed\n')
  await writeFile(join(work, '.env'), 'SECRET')
  await writeFile(join(work, 'data'), Buffer.from([0, 1, 2]))
  if (process.platform !== 'win32') await symlink(join(path, 'base'), join(work, 'link'))
  const { changes } = await reviewTree(work, repo)
  assert.ok(changes.filter((x) => x.file !== 'base').every((c) => c.blocked && !c.patch))
  assert.ok(!JSON.stringify(changes).includes('SECRET'))
  git(path, 'update-index', '--assume-unchanged', 'base')
  await writeFile(join(path, 'base'), 'mine\n')
  await assert.rejects(
    checkFiles(
      path,
      base,
      changes.filter((c) => c.file === 'base'),
      'before',
    ),
    /文件已变动/,
  )
  await assert.rejects(removable(work, repo), /无法完整/)
  assert.equal(await readFile(join(path, 'base'), 'utf8'), 'mine\n')
})
test('a worktree redirected to another admin directory or custom filter is rejected', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sat-compare-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'repo'),
    work = join(root, 'a'),
    other = join(root, 'b')
  git(root, 'init', '--quiet', path)
  git(
    path,
    '-c',
    'user.email=test@example.com',
    '-c',
    'user.name=test',
    'commit',
    '--allow-empty',
    '--quiet',
    '-m',
    'base',
  )
  const repo = { workspace: 'w', path, folder: '', base: await head(path) }
  await addTree(work, repo)
  await addTree(other, repo)
  // Git for Windows hides this file. Replacing it works even when truncation fails.
  await unlink(join(work, '.git'))
  await writeFile(join(work, '.git'), await readFile(join(other, '.git')))
  await assert.rejects(reviewTree(work, repo), /管理目录/)
  git(path, 'config', 'filter.test.clean', 'echo')
  await assert.rejects(reviewTree(other, repo), /过滤器/)
})
