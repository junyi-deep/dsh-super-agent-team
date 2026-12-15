import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { cliCandidates, findCli, windowsPath, scanAgents } from '../src/host/local-agents.ts'
import { launchAgent } from '../src/host/acp-defaults.ts'

test('Windows keeps inherited PATH first and ignores relative and drive-relative search paths', () => {
  const host = {
    Path: ';"D:\\First Tools";.;apps;C:local;\\bin',
    USERPROFILE: 'C:\\Me',
    AppData: 'D:\\App',
    LocalAppData: 'D:\\Local',
    PNPM_HOME: 'D:\\pnpm',
    SCOOP: '.\\scoop',
  }
  const path = windowsPath(host)
  assert.deepEqual(path.split(';').slice(0, 4), [
    'D:\\First Tools',
    'C:\\Me\\.local\\bin',
    'D:\\App\\npm',
    'D:\\pnpm',
  ])
  assert.ok(path.includes('D:\\Local\\Microsoft\\WinGet\\Links'))
  assert.ok(path.includes('C:\\Me\\scoop\\shims'))
  assert.deepEqual(cliCandidates('opencode', 'opencode', 'C:\\Bin', true), [
    'C:\\Bin\\opencode.exe',
    'C:\\Bin\\opencode.cmd',
  ])
  assert.deepEqual(cliCandidates('pi', '\\pi.cmd', path, true), [])
})

test('OpenCode stays native and respects an explicit PATH', () => {
  const original = { command: 'opencode', args: ['acp'], env: { PATH: 'X' } }
  assert.equal(launchAgent(original), original)
})

test(
  'Windows resolves actual files with stale PATH, honours overrides and skips unrelated workspaces',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'SAT CLI 安装 '))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const host = { Path: '', APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir, PNPM_HOME: join(dir, 'pnpm') }
    for (const [cli, file] of [
      ['claude', join(dir, '.local', 'bin', 'claude.exe')],
      ['pi', join(dir, 'pnpm', 'pi.cmd')],
      ['codex', join(dir, 'npm', 'codex.cmd')],
      ['opencode', join(dir, 'Microsoft', 'WinGet', 'Links', 'opencode.exe')],
    ] as const) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'test only')
      assert.equal(await findCli({ cli }, {}, host), file)
      assert.equal(await findCli({ cli }, { Path: '' }, host), undefined)
      assert.equal(
        await findCli({ cli, variable: 'CLI' }, { CLI: join(dir, 'missing.exe') }, host),
        undefined,
      )
      const command = cli === 'claude' ? 'claude-agent-acp' : cli === 'opencode' ? cli : cli + '-acp'
      const env = {
        PATH: windowsPath(host),
        CODEX_PATH: 'codex',
        CLAUDE_CODE_EXECUTABLE: 'claude',
        PI_ACP_PI_COMMAND: 'pi',
      }
      assert.deepEqual(await scanAgents({ agent: { command, env } }), [
        { id: 'agent', cli, found: true, path: file },
      ])
      await rm(file)
      assert.equal(await findCli({ cli }, {}, host), undefined)
    }
  },
)
