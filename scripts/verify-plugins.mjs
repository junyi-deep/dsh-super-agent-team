import { readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire, registerHooks } from 'node:module'
// pnpm isolates undeclared DSH peers. In this dev-only import smoke test,
// resolve those peers from the pinned adapter's own peer set. The installed
// profile uses DSH's loader, never this hook.
const peers = import.meta.resolve('@zaimokuza/dsh-acp-adapter/package.json')
registerHooks({
  resolve(spec, context, next) {
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.includes('/lib/acp/'))
      return next(spec, { ...context, parentURL: peers })
    return next(spec, context)
  },
})
const read = (p) => readFileSync(p, 'utf8')
const [team, bridge] = await Promise.all(
  ['team', 'agent-bridge'].map(async (id) => {
    const root = resolve('dist', id),
      pkg = JSON.parse(read(root + '/package.json'))
    const req = createRequire(root + '/package.json')
    const self = await import(pathToFileURL(req.resolve(pkg.name)))
    assert.equal(typeof self.apply, 'function')
    assert(!self.inject.includes('dshAcp'))
    const patch = read(root + '/cordis.patch.yml')
    const client = read(root + '/lib/client.js')
    assert(!pkg.scripts && !pkg.devDependencies)
    for (const entry of Object.keys(pkg.exports))
      assert(existsSync(req.resolve(pkg.name + (entry === '.' ? '' : entry.slice(1)))))
    assert(client.includes('__ModuleLoader__'))
    if (id === 'team') {
      assert.equal(self.name, 'super-agent-team')
      assert(self.inject.includes('sessions'))
      assert(!existsSync(root + '/lib/acp'))
      assert(!existsSync(root + '/lib/bridges'))
      assert.doesNotMatch(patch, /sat-acp|dsh-agent-bridge/)
      assert.doesNotMatch(client, /sat-acp-legacy-presets|dsh-acp-adapter\/client/)
      assert(!pkg.imports)
      assert.deepEqual(Object.keys(pkg.dependencies), ['zod'])
    } else {
      assert.equal(self.name, 'agent-bridge')
      assert.match(patch, /id: sat-acp\s+name: dsh-agent-bridge\/acp/)
      assert.doesNotMatch(patch, /name: dsh-super-agent-team\b/)
      for (const file of [
        'lib/bridges/claude-agent-acp.js',
        'lib/bridges/codex-acp.js',
        'lib/host/acp-run.js',
      ])
        assert(read(root + '/' + file).length)
      for (const entry of ['/acp', '/legacy-preset'])
        await import(pathToFileURL(req.resolve(pkg.name + entry)))
      const fromAdapter = (path) => import(pathToFileURL(root + '/lib/acp/lib/' + path + '.js'))
      const { RequestError } = await import('@agentclientprotocol/sdk')
      const { AcpClientError } = await fromAdapter('protocol/v1/errors')
      const { retryableRestoreMessage, retryableRestoreReason } = await fromAdapter(
        'host/composition/profile-recovery',
      )
      const reason = 'thread_active_writer'
      const failure = (code, data) =>
        new AcpClientError('protocol-error', 'setup', {
          cause: new RequestError(code, 'private', data),
        })
      const lock = failure(-32600, { reason })
      assert.equal(retryableRestoreReason(lock), 'locked')
      assert.match(retryableRestoreMessage(lock, 'zh-CN', true), /Codex.*未发送/)
      assert.doesNotMatch(retryableRestoreMessage(lock, 'zh-CN', false), /未发送|private/)
      assert.equal(retryableRestoreMessage(failure(-32600, {}), 'zh', true), undefined)
      assert.equal(
        retryableRestoreReason(
          failure(-32015, { 'cognition.ai/errorKind': 'session_locked', 'cognition.ai/retryable': true }),
        ),
        'locked',
      )
      assert.match(
        retryableRestoreMessage(failure(-32600, { reason: 'model_provider_mismatch' }), 'zh', true),
        /服务商/,
      )
    }
    return pkg
  }),
)
assert(!team.dependencies[bridge.name] && !bridge.dependencies[team.name])
console.log('Separate distribution manifests, DSH entries and host imports verified.')
