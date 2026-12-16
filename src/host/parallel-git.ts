import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { Repository } from '../shared/parallel.ts'

export class ParallelError extends Error {}
export function check(value: unknown, note: string): asserts value {
  if (!value) throw new ParallelError(note)
}
export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

// No shell, user-provided flags, inherited Git directory, hooks, pager or
// external diff viewer. Only operate on DSH workspaces resolved by the host.
// Git for Windows recognizes /dev/null but rejects Node's Windows device path.
async function git(cwd: string, args: string[], input?: string, index?: string): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)))
  return new Promise((ok, fail) => {
    const child = execFile(
      'git',
      [
        '--no-pager',
        '--literal-pathspecs',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.quotePath=false',
        '-c',
        'core.autocrlf=false',
        '-c',
        'submodule.recurse=false',
        '-c',
        'protocol.allow=never',
        ...args,
      ],
      {
        cwd,
        windowsHide: true,
        encoding: 'buffer',
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        env: {
          ...env,
          LC_ALL: 'C',
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_NO_LAZY_FETCH: '1',
          ...(index ? { GIT_INDEX_FILE: index } : {}),
        },
      },
      (err, stdout) => {
        if (err) {
          const reason =
            err.code === 'ENOENT'
              ? '找不到 Git 或目录'
              : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
                ? '输出超过 1 MiB'
                : err.killed
                  ? '操作超时'
                  : '请检查仓库、磁盘空间和写入权限'
          return fail(new ParallelError('Git ' + args[0] + ' 失败，' + reason))
        }
        ok(stdout.toString('utf8'))
      },
    )
    child.stdin?.on('error', () => {}).end(input)
  })
}
export async function exists(path: string) {
  return lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })
}
export async function exact(path: string) {
  check(resolve(path) === (await realpath(path)), '目录包含符号链接或已变更')
}
async function safeConfig(path: string) {
  const keys = await git(path, ['config', '--includes', '--list', '--name-only', '-z'])
  check(
    !keys.split('\0').some((k) => /^filter\..+\.(?:process|clean|smudge)$/i.test(k)),
    '仓库含外部文件过滤器，请在本机自行核对',
  )
}
export async function clean(path: string, allowed: string[] = []) {
  await exact(path)
  await safeConfig(path)
  const status = await git(path, [
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignore-submodules=none',
  ])
  check(
    status.split('\0').every((entry) => !entry || allowed.includes(entry.slice(3))),
    '原仓库有尚未提交的改动，请先自行提交或暂存到 stash',
  )
}
export async function head(path: string) {
  await exact(path)
  const top = (await git(path, ['rev-parse', '--show-toplevel'])).trimEnd()
  check(resolve(top) === path, '请选择 Git 仓库根目录')
  const base = (await git(path, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim()
  check(/^[a-f0-9]{40,64}$/.test(base), '仓库还没有提交')
  return base
}
export function tree(root: string, repo: Repository) {
  const path = join(root, repo.folder)
  check(
    !repo.folder ||
      (relative(root, path) === repo.folder && !/[\\/]/.test(repo.folder) && !repo.folder.startsWith('.')),
    '工作树目录无效',
  )
  return path
}
export async function addTree(root: string, repo: Repository) {
  const path = tree(root, repo)
  check(!(await exists(path)), '工作树目录已存在')
  await exact(repo.path)
  await safeConfig(repo.path)
  await git(repo.path, ['worktree', 'add', '--detach', '--', path, repo.base])
  await verifyTree(root, repo)
}
export async function verifyTree(root: string, repo: Repository) {
  const path = tree(root, repo)
  await exact(path)
  await exact(repo.path)
  const meta = await exists(join(path, '.git'))
  check(meta?.isFile() && meta.size < 8192, '工作树元数据已变更')
  const list = await git(repo.path, ['worktree', 'list', '--porcelain', '-z'])
  check(list.split('\0').includes('worktree ' + path.split(sep).join('/')), '工作树不属于当前仓库')
  const dir = (await git(repo.path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd()
  const common = (await git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd()
  check(resolve(dir) === resolve(common), '工作树已指向其他仓库')
  const admin = resolve((await git(path, ['rev-parse', '--absolute-git-dir'])).trimEnd())
  check(dirname(admin) === resolve(dir, 'worktrees'), '工作树管理目录无效')
  await exact(admin)
  const backlink = join(admin, 'gitdir')
  const info = await exists(backlink)
  check(
    info?.isFile() &&
      info.size < 8192 &&
      resolve(admin, (await readFile(backlink, 'utf8')).trimEnd()) === join(path, '.git'),
    '工作树与管理目录不匹配',
  )
  await safeConfig(path)
  return path
}

function safeName(file: string) {
  return (
    file.length <= 1024 &&
    !/[\x00-\x1f\x7f\\:\ufffd]/.test(file) &&
    !file.split('/').some((p) => !p || p === '.' || p === '..' || /^\.git$/i.test(p) || /[. ]$/.test(p))
  )
}

const maxBytes = 512 * 1024
// Inspect every parent without traversing a symlink. Hash the actual bytes,
// including untracked files, independently of Git's index and stat cache.
async function blob(path: string, file: string, base: string) {
  check(safeName(file), '不支持此文件名')
  let current = path
  const parts = file.split('/')
  for (const [i, p] of parts.entries()) {
    current = join(current, p)
    const meta = await exists(current)
    if (!meta) return '0'.repeat(base.length)
    if (i !== parts.length - 1) {
      check(meta.isDirectory(), '父目录不是普通目录')
      continue
    }
    check(meta.isFile() && meta.nlink === 1, '不支持链接、子模块或特殊文件')
    check(meta.size <= maxBytes, '文件超过 512 KiB')
    const bytes = await readFile(current)
    check(!bytes.includes(0) && Buffer.from(bytes.toString()).equals(bytes), '仅支持 UTF-8 文本')
    return createHash(base.length === 64 ? 'sha256' : 'sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex')
  }
  throw new ParallelError('文件名无效')
}
export type Change = { file: string; patch: string; blocked: string; before: string; after: string }
async function diff(path: string, file: string, base: string, index: string): Promise<Change> {
  try {
    check(
      !/(?:^|\/)(?:\.env(?:\.|$)|\.npmrc$|\.netrc$|id_(?:rsa|dsa|ecdsa|ed25519)$|\.gitattributes$)|\.(?:key|pem|p12)$/i.test(
        file,
      ),
      '敏感文件或 Git 属性需手动处理',
    )
    const after = await blob(path, file, base)
    const patch = await git(
      path,
      [
        'diff',
        '--no-color',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        '--full-index',
        '--patch',
        base,
        '--',
        file,
      ],
      undefined,
      index,
    )
    const ids = /^index ([0-9a-f]+)\.\.([0-9a-f]+)(?: 100(?:644|755))?$/m.exec(patch)
    check(
      ids?.[1] &&
        ids[2] === after &&
        !/^(?:new mode|old mode|(?:new|deleted) file mode (?!100(?:644|755))|Binary files )/m.test(patch),
      '不支持权限变化、过滤后的内容或非文本差异',
    )
    check(Buffer.byteLength(patch) <= maxBytes, '差异过大')
    return { file, patch, before: ids[1], after, blocked: '' }
  } catch (err) {
    if (!(err instanceof ParallelError)) throw err
    return { file, patch: '', blocked: err.message, before: '', after: '' }
  }
}
export async function reviewTree(root: string, repo: Repository) {
  const path = await verifyTree(root, repo)
  // A throwaway index based on the launch commit includes untracked files,
  // staged edits and even agent commits without changing the real index.
  const temp = await mkdtemp(join(tmpdir(), 'sat-index-'))
  try {
    const idx = join(temp, 'index')
    await git(path, ['read-tree', repo.base], undefined, idx)
    await git(path, ['add', '-N', '-A', '--', '.'], undefined, idx)
    const raw = await git(
      path,
      ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', repo.base, '--'],
      undefined,
      idx,
    )
    const files = raw.split('\0').filter(Boolean)
    check(files.length <= 80, '差异超过 80 个文件，请在独立会话中缩小改动范围')
    const changes: Change[] = []
    let bytes = 0
    for (const file of files) {
      const d = await diff(path, file, repo.base, idx)
      bytes += Buffer.byteLength(d.patch)
      check(bytes <= maxBytes, '差异合计超过 512 KiB，请在独立会话中缩小改动范围')
      changes.push(d)
    }
    return { changes, version: fingerprint([repo.base, path, changes]) }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
export type Receipt = Pick<Change, 'file' | 'before' | 'after'>
export async function checkFiles(path: string, base: string, files: Receipt[], key: 'before' | 'after') {
  check((await head(path)) === base, '原仓库的提交已变化，请重新并跑')
  await safeConfig(path)
  check(
    !(await git(path, [
      'diff',
      '--cached',
      '--no-ext-diff',
      '--name-only',
      base,
      '--',
      ...files.map((f) => f.file),
    ])),
    '选中的文件有暂存更改，已停止操作',
  )
  for (const item of files) {
    check((await blob(path, item.file, base)) === item[key], '文件已变动，未覆盖 ' + item.file)
    if (
      'patch' in item &&
      typeof item.patch === 'string' &&
      process.platform !== 'win32' &&
      !/^0+$/.test(item[key])
    ) {
      const mode = /^(?:index [a-f0-9.]+|(?:new|deleted) file mode) (100644|100755)$/m.exec(item.patch)?.[1]
      const meta = await lstat(join(path, item.file))
      check(mode && (mode === '100755') === !!(meta.mode & 0o100), '文件执行权限有变化，未覆盖 ' + item.file)
    }
  }
}
export async function applyChanges(
  path: string,
  patch: string,
  reverse: boolean,
  verify: () => Promise<void>,
) {
  const args = ['apply', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : [])]
  await git(path, [...args, '--check', '-'], patch)
  await verify()
  await git(path, [...args, '-'], patch)
}
export async function removable(root: string, repo: Repository) {
  const path = await verifyTree(root, repo)
  check(
    (await head(path)) === repo.base &&
      (await git(path, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() === 'HEAD',
    '工作树有独立提交或已切换分支，请手动保留并清理',
  )
  check(
    !(await git(path, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'])),
    '工作树有被忽略的文件，请先自行移走',
  )
  check(
    !(await git(path, ['diff', '--cached', '--no-ext-diff', '--name-only', repo.base])),
    '工作树有暂存更改，请先自行处理',
  )
  const { changes, version } = await reviewTree(root, repo)
  check(
    changes.every((c) => !c.blocked),
    '工作树包含无法完整核对的改动，请先自行处理',
  )
  return { changes, version }
}
export async function removeTree(root: string, repo: Repository, version: string) {
  const path = tree(root, repo)
  const latest = await removable(root, repo)
  check(latest.version === version, '工作树已变动，取消清理')
  if (latest.changes.length)
    await applyChanges(path, latest.changes.map((c) => c.patch).join(''), true, () =>
      checkFiles(path, repo.base, latest.changes, 'after'),
    )
  // No --force, even for our own detached trees.
  await git(repo.path, ['worktree', 'remove', '--', path])
}
