import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { realpath, mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { localClaudeUsage } from '../src/host/claude-usage.ts'

test('Claude usage is scoped to the bound local session and deduplicated by message', async (t) => {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'sat-usage-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const cwd = join(home, 'project')
  const id = randomUUID()
  const db = new DatabaseSync(join(home, 'sidecar.sqlite'))
  db.exec(
    'CREATE TABLE bindings (dsh_session_id TEXT, acp_provider_id TEXT, acp_session_id TEXT, payload TEXT)',
  )
  db.prepare('INSERT INTO bindings VALUES (?,?,?,?)').run(
    's',
    'acp-claude',
    id,
    JSON.stringify({
      agentSessionId: id,
      provider: 'acp-claude',
      executionHost: 'local',
      workspaceId: 'w',
      canonicalCwd: cwd,
    }),
  )
  db.close()
  const dir = join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  await mkdir(dir, { recursive: true })
  const file = join(dir, id + '.jsonl')
  const row = (mid: string, extra = {}) =>
    JSON.stringify({
      type: 'assistant',
      sessionId: id,
      cwd,
      message: {
        id: mid,
        usage: {
          input_tokens: 2,
          cache_read_input_tokens: 4,
          cache_creation_input_tokens: 1,
          output_tokens: 3,
        },
      },
      ...extra,
    }) + '\n'
  const read = () => localClaudeUsage(home, 's', 'w', cwd, home)
  assert.equal(await read(), null)
  await writeFile(
    file,
    row('a') + row('a') + row('b', { sessionId: 'elsewhere' }) + row('c', { isSidechain: true }),
  )
  assert.deepEqual(await read(), { input: 2, read: 4, write: 1, output: 3 })
  assert.equal(await localClaudeUsage(home, 's', 'elsewhere', cwd, home), null)
  await appendFile(file, row('d'))
  assert.deepEqual(await read(), { input: 4, read: 8, write: 2, output: 6 })
  await appendFile(file, '{')
  assert.equal(await read(), null)
})
