import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const pkg = '@zaimokuza/dsh-acp-adapter'
const root = dirname(fileURLToPath(import.meta.resolve(pkg + '/package.json')))
const script = (name: string) => new URL('../scripts/' + name + '.mjs', import.meta.url)
const { buildCommandBridge } = await import(script('acp-command-bridge').href)
const { buildStandalone } = await import(script('build-standalone').href)

test('standalone ESM is generated from shipped ACP methods and checks the original signatures', async (t) => {
  const dest = await mkdtemp(join(tmpdir(), 'sat-generated-'))
  t.after(() => rm(dest, { recursive: true, force: true }))
  await buildCommandBridge(root, dest)
  await buildStandalone(root, dest)
  const methods = await import(pathToFileURL(join(dest, 'standalone-methods.mjs')).href)
  const { matches, prepare } = await import(pathToFileURL(join(dest, 'standalone.mjs')).href)
  assert.deepEqual(Object.keys(methods), ['acceptNotification', 'executionStream', 'probeAndCache', 'prompt'])
  for (const key of Object.keys(methods)) {
    const { file, hash } = methods[key]
    const original = (await readFile(join(root, file), 'utf8')).replaceAll('\r\n', '\n')
    const at = original.indexOf(
      '    ' + (key === 'probeAndCache' || key === 'prompt' ? 'async ' : '') + key + '(',
    )
    assert.ok(at > 0, key)
    const body = original.slice(at + 4, original.indexOf('\n    }', at) + 6)
    assert.equal(createHash('sha256').update(body).digest('hex'), hash)
    assert.ok(!matches(() => {}, hash))
  }
  const activate = await prepare(dirname(fileURLToPath(import.meta.url)), { probeCacheFor: () => undefined })
  const support = activate()
  assert.equal(support.attach('acp-missing'), false)
  support.dispose()
})

test('standalone support is reversible, leaves existing custom methods alone and refuses unknown versions', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sat-standalone-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const base = join(dir, 'node_modules', pkg)
  await mkdir(base, { recursive: true })
  await copyFile(script('standalone-support'), join(dir, 'standalone.mjs'))
  await writeFile(join(base, 'package.json'), JSON.stringify({ name: pkg, version: '0.4.0-rc.1.4' }))
  const source = `
    export class Runtime { prompt() { return 'base' } }
    export class Profile { executionStream() { return 'ordinary' } }
    export class Probe { probeAndCache() { return 'old' } }
    export class Projector { acceptNotification() { return 'original' } }
  `
  const fixture = join(base, 'fixture.mjs')
  await writeFile(fixture, source)
  const { Profile, Probe, Projector } = await import(pathToFileURL(fixture).href)
  const entries = Object.entries({
    prompt: 'Runtime',
    executionStream: 'Profile',
    probeAndCache: 'Probe',
    acceptNotification: 'Projector',
  })
  await writeFile(
    join(dir, 'standalone-methods.mjs'),
    entries
      .map(([key, type]) => {
        const body = source.split('class ' + type + ' { ')[1]!.split(' }\n')[0]!
        const hash = createHash('sha256').update(body).digest('hex')
        return `export const ${key}={file:'fixture.mjs',type:'${type}',hash:'${hash}',bind:async()=>function(){return 'installed'}}`
      })
      .join('\n'),
  )
  const { prepare } = await import(pathToFileURL(join(dir, 'standalone.mjs')).href)
  const probe = new Probe()
  const profile = Object.assign(new Profile(), { models: { probeGeneration: { probe } } })
  const registry = { probeCacheFor: (id: string) => (id === 'known' ? profile : undefined) }
  const activate = await prepare(dir, registry)
  const support = activate()
  assert.equal(support.attach('acp-missing'), false)
  assert.equal(support.attach('acp-known'), true)
  const marked = { messages: [{ source: { kind: 'user', rpcId: 'sat-command-' + crypto.randomUUID() } }] }
  assert.equal(profile.executionStream({ messages: [] }), 'ordinary')
  assert.equal(profile.executionStream(marked), 'installed')
  assert.equal(new Profile().executionStream(marked), 'ordinary')
  assert.equal(new Probe().probeAndCache('acp-known'), 'old')
  assert.equal(probe.probeAndCache('acp-known'), 'installed')
  const other = () => 'another integration'
  Projector.prototype.acceptNotification = other
  support.dispose()
  support.dispose()
  assert.equal(Projector.prototype.acceptNotification, other)
  assert.equal(Object.hasOwn(profile, 'executionStream'), false)
  assert.equal(profile.executionStream(marked), 'ordinary')
  assert.equal(probe.probeAndCache('acp-known'), 'old')
  Profile.prototype.executionStream = other
  await assert.rejects(prepare(dir, registry), /incompatible-executionStream/)
  const otherDir = join(dir, 'unsupported')
  const unknown = join(otherDir, 'node_modules', pkg)
  await mkdir(unknown, { recursive: true })
  await writeFile(join(unknown, 'package.json'), JSON.stringify({ name: pkg, version: '0.4.0' }))
  await assert.rejects(prepare(otherDir, registry), /unsupported-standalone/)
})
