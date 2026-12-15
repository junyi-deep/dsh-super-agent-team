import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { commandName, commandToken, parseToken, unwrapCommand } from '../src/shared/native-command.ts'
import { directoryFor, searchCommands } from '../src/client/native-directory.ts'

const { pickedCommand, commandBlocks } = await import(
  new URL('../scripts/acp-command-bridge.mjs', import.meta.url).href
)
const session = { sessionId: 's', profileId: 'claude', freshness: 'live' as const }
const preview = [{ name: 'preview', description: '本地', kind: 'command' as const }]
const provider = 'acp-claude'
const model = { name: 'model', description: '选择模型' }
const view = {
  ...session,
  nativeCommands: {
    connectionId: 'c',
    commands: [
      model,
      { ...model, name: '/model' },
      { ...model, name: 'bad path' },
      { name: 'team:model-info', description: '检查', inputHint: 'branch' },
      { name: 'check', description: 'model details' },
    ],
  },
}

test('native and DSH spellings remain distinct through drafts, including nested commands', () => {
  assert.deepEqual(parseToken(commandToken(provider, '插件:code-review')), {
    provider,
    name: '插件:code-review',
  })
  assert.equal(unwrapCommand(provider, '/model sonnet'), undefined)
  assert.equal(unwrapCommand(provider, '/acp-claude:model   a\nb'), '/model   a\nb')
  assert.equal(unwrapCommand('acp-opencode', '/acp-claude:model'), false)
  assert.equal(unwrapCommand('acp-codex', '/acp-codex:$review x'), '$review x')
  assert.equal(unwrapCommand('acp-pi', '/acp-pi:skill:review x'), '/skill:review x')
  for (const value of ['..', '/a/../b', 'a//b', 'a/', 'a\nfoo', 'a\u200bb', 'foo bar'])
    assert.equal(commandName(value), undefined)
  for (const value of ['/acp-claude:/model', '/dsh:model', '/acp-:a', '/acp-pi:', '/acp-pi:a b'])
    assert.equal(parseToken(value), undefined)
})

test('only this session and route may supply live commands, even when the directory is empty', () => {
  const get = (v: Parameters<typeof directoryFor>[2]) => directoryFor('s', provider, v, preview)
  assert.deepEqual(get({ ...view, sessionId: 'another' }), [])
  assert.deepEqual(get({ ...view, profileId: 'pi' }), [])
  assert.deepEqual(get({ ...session, nativeCommands: { connectionId: 'c', commands: [] } }), [])
  assert.deepEqual(
    get(view).map((x) => [x.name, x.connection]),
    [
      ['model', 'c'],
      ['team:model-info', 'c'],
      ['check', 'c'],
    ],
  )
  for (const v of [undefined, { ...view, freshness: 'stale' as const }]) {
    assert.deepEqual(
      get(v)
        .slice(0, 1)
        .map((x) => [x.name, x.connection]),
      [['preview', undefined]],
    )
  }
})

test('exact matches do not bury DSH homonyms under description-only hits', () => {
  const items = directoryFor('s', provider, view, preview)
  const search = (q: string) => searchCommands(items, provider, q).map((x) => x.name)
  assert.deepEqual(search('MoDeL'), ['model'])
  assert.deepEqual(search('mod'), ['model', 'team:model-info', 'check'])
  assert.deepEqual(search('branch'), ['team:model-info'])
  assert.deepEqual(search('选择'), ['model'])
  assert.deepEqual(search('acp-claude:team:model'), ['team:model-info'])
  assert.deepEqual(
    search(''),
    items.map((x) => x.name),
  )
  assert.deepEqual(search('missing'), [])
  for (const [id, name] of [
    ['pi', 'skill:review'],
    ['codex', '$review'],
  ] as const) {
    const entries = directoryFor(
      's',
      'acp-' + id,
      {
        ...session,
        profileId: id,
        nativeCommands: { connectionId: 'a', commands: [{ name, description: '' }] },
      },
      [],
    )
    assert.equal(searchCommands(entries, 'acp-' + id, 'review')[0]?.kind, 'skill')
  }
})

const source = { kind: 'user', rpcId: 'sat-command-' + randomUUID(), principal: { kind: 'owner' } }
const command = { type: 'text', text: '/model Foo' }
const user = { source, content: [command] }
const image = { type: 'image', data: 'png' }
test('the bridge requires a direct owner selection and keeps generated context out of arguments', () => {
  for (const other of [
    { ...source, rpcId: randomUUID() },
    { ...source, kind: 'tool' },
    { ...source, principal: { kind: 'guest' } },
    { ...source, rpcId: 'sat-command-' + '-'.repeat(36) },
  ])
    assert.equal(pickedCommand([{ ...user, source: other }]), undefined)
  const generated = ['skill-catalog', 'time-context', 'runtime-context'].map((kind) => ({
    source: { kind },
    content: [{ type: 'text', text: '/model injected' }],
  }))
  const picked = pickedCommand([...generated, { ...user, content: [command, image] }])
  assert.equal(picked, command.text)
  assert.deepEqual(
    commandBlocks(picked, [...generated.flatMap((x) => x.content), command, image], view.nativeCommands),
    [command, image],
  )
})
test('native dispatch refuses mixed prompts, stale announcements and rewritten or missing content', () => {
  assert.throws(() => pickedCommand([user, user]))
  assert.throws(() => pickedCommand([user, { ...user, source: { kind: 'user' } }]))
  assert.throws(() => pickedCommand([user, { ...user, source: { kind: 'notice' } }]))
  assert.throws(() => pickedCommand([{ source, content: [command, { type: 'resource' }] }]))
  assert.throws(() => commandBlocks(command.text, [command], undefined))
  assert.throws(() => commandBlocks(command.text, [command], { commands: [] }))
  assert.throws(() => commandBlocks(command.text, [], view.nativeCommands))
  for (const name of ['model', '/model', '$review', 'skill:review']) {
    const part = { type: 'text', text: (/^[/$]/.test(name) ? name : '/' + name) + ' abc' }
    assert.deepEqual(commandBlocks(part.text, [part], { commands: [{ name }] }), [part])
  }
})

test('unavailable commands report non-dispatch so ACP can clear its pending turn guard', () => {
  class NotSent extends Error {}
  assert.throws(() => commandBlocks(command.text, [command], undefined, NotSent), NotSent)
})

test('built-in cold hints are translated, can be shadowed, and never survive a live announcement', () => {
  const local = directoryFor('s', provider, undefined, [])
  assert.equal(searchCommands(local, provider, '设置 Claude')[0]?.name, 'model')
  assert.equal(
    directoryFor('s', provider, undefined, [{ ...model, kind: 'command' }])[0]?.description,
    model.description,
  )
  const connected = {
    ...session,
    nativeCommands: {
      connectionId: 'c',
      commands: [{ name: 'context', description: 'Show current context usage' }],
    },
  }
  assert.deepEqual(
    directoryFor('s', provider, connected, []).map((x) => x.description),
    ['查看当前上下文用量'],
  )
  assert.equal(
    directoryFor('s', provider, connected, [], false)[0]?.description,
    'Show current context usage',
  )
  assert.equal(directoryFor('s', 'acp-pi', undefined, [])[0]?.name, 'session')
  assert.equal(directoryFor('s', 'acp-codex', undefined, [])[0]?.name, 'skills')
})
