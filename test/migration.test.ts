import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { migrateSelector, migrateProfile } = await import(
  new URL('../scripts/migrate-bridge.mjs', import.meta.url).href
)

test('migration preserves both independent adapter and sat profiles byte for byte, even empty maps', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sat-migrate-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'cordis.patch.yml')
  const raw = `# unicode 配置
- id: dsh-acp-adapter
  config: {agents: {custom: {name: dsh-super-agent-team/acp}}}
- id: sat-acp
  name: 'dsh-super-agent-team/acp' # preserving
  config:
    agents: {}
- id: something
  disabled: !!js "true"
`.replaceAll('\n', '\r\n')
  await writeFile(file, raw)
  assert.equal(migrateProfile(dir), 'migration-needed')
  assert.equal((await readdir(dir)).length, 1)
  assert.equal(migrateProfile(dir, true), 'migrated')
  assert.equal(migrateProfile(dir, true), 'unchanged')
  assert.equal(
    await readFile(file, 'utf8'),
    raw.replace("'dsh-super-agent-team/acp'", "'dsh-agent-bridge/acp'"),
  )
  const backup = (await readdir(dir)).find((name) => name.includes('before-agent-bridge-'))!
  assert.equal(await readFile(join(dir, backup), 'utf8'), raw)
  assert.throws(() => migrateSelector(raw + '- id: sat-acp\n'), /多个/)
  assert.throws(() => migrateSelector(raw.replace("'dsh-super-agent-team/acp'", "'other/adapter'")), /名称/)
})

test('migration CLI runs from a symlinked profile and only applies on request', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sat-link-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const scripts = join(dir, 'scripts')
  await symlink(join(import.meta.dirname, '../scripts'), scripts, 'junction')
  const file = join(dir, 'cordis.patch.yml')
  const raw = '- id: sat-acp\n  name: dsh-super-agent-team/acp\n'
  await writeFile(file, raw)
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [join(scripts, 'migrate-bridge.mjs'), dir, ...args], {
      encoding: 'utf8',
    }).trim()
  assert.equal(run(), 'migration-needed')
  assert.equal(await readFile(file, 'utf8'), raw)
  assert.equal(run('--apply'), 'migrated')
  assert.equal(await readFile(file, 'utf8'), raw.replace('dsh-super-agent-team', 'dsh-agent-bridge'))
  assert.equal(run('--apply'), 'unchanged')
})
