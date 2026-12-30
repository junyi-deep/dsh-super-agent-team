import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { defaultAgents } from './acp-defaults.ts'
import { isMap, isSeq, parseDocument } from 'yaml'

const legacy = 'dsh-super-agent-team/acp'

// DSH profiles share the ACP database, but each owns its agents setting.
// Even a first scan in another profile records four identities and a fork
// scope. Don't confuse that bootstrap state with an existing conversation.
function unusedDefaults(db: DatabaseSync) {
  const profiles = db
    .prepare('SELECT profile_id, present, incarnation FROM profile_instances ORDER BY profile_id LIMIT 5')
    .all()
  const defaults = Object.keys(defaultAgents()).sort()
  if (
    profiles.length !== defaults.length ||
    profiles.some((row, i) => row.present !== 1 || row.incarnation !== null || row.profile_id !== defaults[i])
  )
    return false
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => String(r.name))
  if (
    !['bindings', 'dispatch_ledger', 'recovery_states', 'native_fork_scope'].every((t) => tables.includes(t))
  )
    return false
  const scopes = db.prepare('SELECT singleton, scope_id FROM native_fork_scope LIMIT 2').all()
  if (scopes.length !== 1 || scopes[0]?.singleton !== 1 || !scopes[0].scope_id) return false
  for (const table of tables) {
    if (table === 'profile_instances' || table === 'native_fork_scope') continue
    if (!/^[a-z_]+$/.test(table) || db.prepare(`SELECT 1 FROM "${table}" LIMIT 1`).get()) return false
  }
  return true
}

// A patch with both id and name does not match the new module name. Never
// re-seed an apparently empty config before the operator/installer renames it.
// Do not import accounts from another plugin or evaluate YAML tags.
export function checkBridgeMigration(
  profile: { patchPath?: string; home?: string } | undefined,
  root: string | undefined,
  configured: boolean,
) {
  for (const path of [profile?.patchPath, profile?.home && join(profile.home, 'cordis.patch.yml')]) {
    if (!path || !existsSync(path)) continue
    const doc = parseDocument(readFileSync(path, 'utf8'), { logLevel: 'silent' })
    if (doc.errors.length) throw Error('无法核对 Agent Bridge 配置，请检查 DSH 配置文件。')
    if (
      isSeq(doc.contents) &&
      doc.contents.items.some(
        (row) => isMap(row) && String(row.get('id')) === 'sat-acp' && String(row.get('name')) === legacy,
      )
    )
      throw Error('请将 sat-acp 旧配置的模块名迁移至 dsh-agent-bridge/acp，保留原有 agents 后重启。')
  }
  // Explicitly configured empty maps express a user choice. An omitted map
  // while an active profile exists could instead invalidate every binding.
  if (configured || !root) return
  const path = join(root, 'sidecar.sqlite')
  if (!existsSync(path)) return
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec('BEGIN')
    const has = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'profile_instances'")
      .get()
    if (!has || !db.prepare('SELECT 1 FROM profile_instances WHERE present=1 LIMIT 1').get()) return
    if (unusedDefaults(db)) return 'unused-defaults'
    throw Error('发现旧版外部会话配置，请先恢复 sat-acp 的 agents，避免丢失已有绑定。')
  } finally {
    db.close()
  }
}
