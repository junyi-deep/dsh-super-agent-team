import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { localCommands } from '../src/host/local-commands.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'sat commands '))
  t.after(() => rm(root, { force: true, recursive: true }))
  const cwd = join(root, 'repo')
  const home = join(root, 'home')
  await mkdir(join(cwd, '.git'), { recursive: true })
  await mkdir(home)
  async function put(path: string, text: string, base = cwd) {
    const file = join(base, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
    return file
  }
  return { cwd, home, root, put, scan: (provider: string) => localCommands(provider, cwd, home) }
}

test('Claude previews use the command path or skill name, with local overrides and explicit opt-outs', async (t) => {
  const { put, home, scan } = await fixture(t)
  await put(
    '.claude/commands/ui/check.md',
    '---\nname: ignored\ndescription: "UI: lint"\n---\n!\`some tool\`',
  )
  await put('.claude/commands/ui/check.md', '---\ndescription: global\n---', home)
  await put(
    '.claude/skills/pkg/SKILL.md',
    '\uFEFF---\r\nname: release\r\ndescription: >-\r\n  Deploy\r\n  app\r\ndisable-model-invocation: true\r\n---\r\nprivate instructions',
  )
  await put('.claude/commands/release.md', 'ignored namesake')
  await put('.claude/skills/hidden/SKILL.md', '---\nuser-invocable: false\n---')
  await put('.claude/commands/hidden.md', 'also hidden', home)
  await put('.claude/commands/global.md', 'private first line\n---\ndescription: not frontmatter\n---', home)
  assert.deepEqual(await scan('acp-claude'), [
    { name: 'global', description: '', kind: 'command' },
    { name: 'release', description: 'Deploy app', kind: 'skill' },
    { name: 'ui:check', description: 'UI: lint', kind: 'command' },
  ])
})

test('OpenCode uses slash-separated paths and skill IDs, without exposing supporting Markdown files', async (t) => {
  const { put, home, scan } = await fixture(t)
  await put('.opencode/commands/team/db/review.md', '---\ndescription: Check SQL\n---')
  await put('.config/opencode/command/list.md', 'private prompt', home)
  await put('.opencode/skills/team/ops/SKILL.md', '---\nname: Operations\ndescription: Deploy\n---')
  await put('.opencode/skills/team/ops/docs/mock/SKILL.md', 'not a separate skill')
  await put('.opencode/skills/readme.md', '---\ndescription: Documentation\n---')
  await put('.agents/skills/test/SKILL.md', '---\ndescription: Checks\n---')
  assert.deepEqual(await scan('acp-opencode'), [
    { name: 'list', description: '', kind: 'command' },
    { name: 'ops', description: 'Deploy', kind: 'skill' },
    { name: 'readme', description: 'Documentation', kind: 'skill' },
    { name: 'team/db/review', description: 'Check SQL', kind: 'command' },
    { name: 'test', description: 'Checks', kind: 'skill' },
  ])
})

test('Pi prompt templates are shallow. Skills keep their native skill prefix', async (t) => {
  const { put, home, scan, cwd } = await fixture(t)
  await put('.pi/agent/trust.json', JSON.stringify({ [await realpath(cwd)]: true }), home)
  await put('.pi/prompts/review.md', '---\ndescription: Review\n---')
  await put('.pi/prompts/tools/build.md', 'unsupported nesting')
  await put('.pi/skills/group/task/SKILL.md', '---\nname: sort\ndescription: Sort\n---')
  await put('.pi/skills/no-description/SKILL.md', 'private')
  await put('.pi/agent/prompts/deploy.md', 'private', home)
  await put('.agents/skills/local/SKILL.md', '---\ndescription: Local\n---')
  assert.deepEqual(await scan('acp-pi'), [
    { name: 'deploy', description: '', kind: 'command' },
    { name: 'review', description: 'Review', kind: 'command' },
    { name: 'skill:local', description: 'Local', kind: 'skill' },
    { name: 'skill:sort', description: 'Sort', kind: 'skill' },
  ])
})

test('Pi preview respects project trust without changing it, including the nearest refusal', async (t) => {
  const { put, home, scan, cwd, root } = await fixture(t)
  await put('.pi/prompts/project.md', 'local')
  await put('.pi/agent/prompts/global.md', 'global', home)
  const names = async () => (await scan('acp-pi')).map((item) => item.name)
  assert.deepEqual(await names(), ['global'])
  const rules = { [await realpath(root)]: true }
  await put('.pi/agent/trust.json', JSON.stringify(rules), home)
  assert.deepEqual(await names(), ['global', 'project'])
  await put('.pi/agent/trust.json', JSON.stringify({ ...rules, [await realpath(cwd)]: false }), home)
  assert.deepEqual(await names(), ['global'])
})

test('Codex scans only skill metadata up to the checkout root and explicit user locations', async (t) => {
  const { root, put, cwd, home } = await fixture(t)
  const child = join(cwd, 'src')
  await put('.agents/skills/outside/SKILL.md', '---\nname: outside\ndescription: Outside\n---', root)
  await put('.agents/skills/main/SKILL.md', '---\nname: main\ndescription: Main\n---')
  await put('.agents/skills/main/SKILL.md', '---\nname: main\ndescription: Home\n---', home)
  await put('.codex/skills/review/SKILL.md', '---\nname: review\ndescription: Review\n---', home)
  await put('.codex/prompts/build.md', 'unsupported', home)
  await put('.agents/skills/test/SKILL.md', '---\nname: test\ndescription: Project\n---', child)
  assert.deepEqual(await localCommands('acp-codex', child, home), [
    { name: '$main', description: 'Main', kind: 'skill' },
    { name: '$review', description: 'Review', kind: 'skill' },
    { name: '$test', description: 'Project', kind: 'skill' },
  ])
})

test('unknown providers, malformed headers, hidden entries and oversized metadata are ignored', async (t) => {
  const { scan, put } = await fixture(t)
  await put('.claude/commands/no.md', '---\ndescription: [\n---')
  await put('.claude/commands/alias.md', '---\nprivate: &secret data\ndescription: *secret\n---')
  await put('.claude/commands/invalid name.md', 'unsafe name')
  await put('.claude/commands/.private/secret.md', 'private')
  await put('.claude/commands/large.md', '---\ndescription: ' + 'x'.repeat(8192) + '\n---')
  await put(
    '.claude/commands/shown.md',
    '---\ndescription: ' + 'y'.repeat(320) + '\n---\n' + 'private'.repeat(2000),
  )
  await put('.claude/commands/too/deep/to/reach/this/path/test.md', 'too deep')
  assert.deepEqual(await scan('acp-unknown'), [])
  assert.deepEqual(await scan('dsh'), [])
  assert.deepEqual(await scan('acp-claude'), [
    { name: 'shown', description: 'y'.repeat(240), kind: 'command' },
  ])
})

test('a partial header at a read boundary cannot expose a disabled command', async (t) => {
  const { scan, put } = await fixture(t)
  const prefix = '---\ndescription: '.padEnd(508, 'a') + '\n---'
  await put('.claude/commands/full.md', prefix + '\nprivate instructions')
  await put('.claude/commands/hidden.md', prefix + 'extra: 1\nuser-invocable: false\n---')
  assert.deepEqual(await scan('acp-claude'), [
    { name: 'full', description: 'a'.repeat(240), kind: 'command' },
  ])
})

test('local previews have a shared file budget across all locations', async (t) => {
  const { scan, put, home, cwd } = await fixture(t)
  await put('.pi/agent/trust.json', JSON.stringify({ [await realpath(cwd)]: true }), home)
  for (let i = 0; i < 195; i++) await put('.pi/prompts/file' + i + '.md', 'body')
  await put('.pi/agent/prompts/global.md', 'body', home)
  const rows = await scan('acp-pi')
  assert.equal(rows.length, 192)
  assert.ok(rows.every(({ name }) => name.startsWith('file')))
})

test(
  'symlinked configuration, nested directories and files are skipped',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { put, home, root, cwd, scan } = await fixture(t)
    const target = await put('external/commands/leak.md', '---\ndescription: Private\n---', root)
    await symlink(join(root, 'external'), join(home, '.claude'))
    await mkdir(join(cwd, '.claude/commands'), { recursive: true })
    await symlink(dirname(target), join(cwd, '.claude/commands/sub'))
    await symlink(target, join(cwd, '.claude/commands/alias.md'))
    await mkdir(join(cwd, '.claude/skills/link'), { recursive: true })
    await symlink(target, join(cwd, '.claude/skills/link/SKILL.md'))
    assert.deepEqual(await scan('acp-claude'), [])
  },
)

test('an alias of a bundled Codex or Claude launch previews only the selected project', async (t) => {
  const { commandScope } = await import('../src/host/acp-defaults.ts')
  const { cwd, home, put } = await fixture(t)
  for (const kernel of ['claude', 'codex'] as const) {
    const command = kernel === 'codex' ? 'codex-acp' : 'claude-agent-acp'
    const profile = { command, env: {}, args: [], runtime: kernel }
    const scope = commandScope('work', profile, {})
    assert.deepEqual(scope, { kernel, projectOnly: true })
    const path = kernel === 'codex' ? '.agents/skills/' : '.claude/skills/'
    const header = '---\ndescription: Check\n---\nprivate contents'
    await put(path + 'review/SKILL.md', header)
    await put(path + 'private/SKILL.md', header, home)
    assert.deepEqual(await localCommands('acp-work', cwd, home, scope), [
      { kind: 'skill', name: kernel === 'codex' ? '$review' : 'review', description: 'Check' },
    ])
    const nested = join(cwd, 'nested')
    await mkdir(nested, { recursive: true })
    assert.deepEqual(await localCommands('acp-work', nested, home, scope), [])
    assert.deepEqual(await localCommands('acp-work', home, home, scope), [])
    assert.equal(commandScope(kernel, profile, {})?.projectOnly, false)
    const customized: Parameters<typeof commandScope>[1][] = [
      { ...profile, env: { HOME: '/elsewhere' } },
      { ...profile, env: { CLAUDE_CONFIG_DIR: '/elsewhere' } },
      { ...profile, env: { CODEX_HOME: '/elsewhere' } },
      { ...profile, args: ['--profile', 'different'] },
      { ...profile, command: '/opt/other/' + command },
      { ...profile, command: 'wrapper' },
      { ...profile, runtime: kernel === 'codex' ? 'claude' : 'codex' },
    ]
    for (const alternate of customized) {
      assert.equal(commandScope('work', alternate, {}), undefined)
      assert.equal(commandScope(kernel, alternate, {}), undefined)
    }
    assert.equal(
      commandScope('work', profile, { [kernel === 'claude' ? 'claude_config_dir' : 'codex_home']: '/other' }),
      undefined,
    )
  }
})
