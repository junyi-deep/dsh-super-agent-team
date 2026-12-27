// Offline conversion of one Cordis selector. Preserve bytes outside the
// selector, including comments, expressions, environment and custom profiles.
import { isMap, isSeq, isScalar, parseDocument } from 'yaml'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function migrateSelector(text) {
  const doc = parseDocument(text, { logLevel: 'silent' })
  if (doc.errors.length || !isSeq(doc.contents)) throw Error('请先核对配置文件格式')
  const entries = doc.contents.items.filter((x) => isMap(x) && x.get('id') === 'sat-acp')
  if (entries.length > 1) throw Error('有多个 sat-acp 条目，需要核对')
  const item = entries[0]
  if (!item) return text
  const name = item.get('name', true)
  if (name === undefined || name.value === 'dsh-agent-bridge/acp') return text
  if (!isScalar(name) || name.value !== 'dsh-super-agent-team/acp' || !name.range)
    throw Error('旧条目名称无法核对')
  const [from, to] = name.range
  const value = text.slice(from, to)
  if (!/^(['"]?)dsh-super-agent-team\/acp\1$/.test(value)) throw Error('暂不支持计算生成的模块名')
  return (
    text.slice(0, from) + value.replace('dsh-super-agent-team/acp', 'dsh-agent-bridge/acp') + text.slice(to)
  )
}
export function migrateProfile(dir, apply = false) {
  const path = join(dir, 'cordis.patch.yml')
  if (!lstatSync(path).isFile()) throw Error('只支持本机普通配置文件')
  const before = readFileSync(path, 'utf8')
  const after = migrateSelector(before)
  if (before === after) return 'unchanged'
  if (!apply) return 'migration-needed'
  const backup = path + '.before-agent-bridge-' + randomUUID()
  writeFileSync(backup, before, { flag: 'wx', mode: 0o600 })
  const next = backup + '.next'
  writeFileSync(next, after, { flag: 'wx', mode: 0o600 })
  if (readFileSync(path, 'utf8') !== before) throw Error('配置已改变，请退出宿主后重试')
  renameSync(next, path)
  return 'migrated'
}
if (import.meta.main) {
  if (!process.argv[2] || process.argv.length > 4 || (process.argv[3] && process.argv[3] !== '--apply'))
    throw Error('Usage: node migrate-bridge.mjs <profile directory> [--apply]')
  console.log(migrateProfile(resolve(process.argv[2]), process.argv[3] === '--apply'))
}
