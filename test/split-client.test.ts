import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import { setImmediate as tick } from 'node:timers/promises'
import { optionalClient } from '../src/client/client-state.ts'

// Load the actual Team client without launching a browser.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-dom')
      return { url: 'data:text/javascript,export const createPortal=()=>{}', shortCircuit: true }
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client')
      return {
        url: 'data:text/javascript,export const Menu={}, Tooltip={}, FishLogo={}',
        shortCircuit: true,
      }
    return next(specifier, context)
  },
})
const team = await import('../src/client/index.tsx').finally(() => hooks.deregister())

function fixture(withNavigation = false) {
  const registered = new Set<string>()
  const mounted: string[] = []
  const add = (key: string) => {
    assert.ok(!registered.has(key), 'duplicate UI registration ' + key)
    registered.add(key)
    return () => registered.delete(key)
  }
  const ctx = {
    agentBridgeNavigation: withNavigation ? { open() {} } : undefined,
    inject(ids: string[], fn: (scope: Context) => void) {
      if (ids.includes('agentBridgeNavigation') && !withNavigation) return
      if (ids.some((id) => ['configForms', 'locale', 'remote.schedule', 'uiConversation'].includes(id)))
        return
      fn(scope)
    },
    effect(fn: () => unknown) {
      fn()
    },
    provide(key: string, value: unknown) {
      Object.assign(scope, { [key]: value })
    },
    remote: {
      $mount({ package: pkg }: { package: string }) {
        mounted.push(pkg)
      },
      superAgentTeam: {},
      models: {},
    },
    slots: {
      entriesOfSlot() {
        return []
      },
      inject(_name: string, fn: () => void) {
        fn()
      },
      register({ name, id, key }: { name: string; id?: string; key?: string }) {
        return add(name + '/' + (key || id || ''))
      },
    },
    inputTriggers: {
      registerSource(source: { name: string }) {
        return add('trigger/' + source.name)
      },
    },
  }
  const scope = ctx as unknown as Context
  return { registered, mounted, scope }
}

test('Team mounts independently without registering kernel controls, import or delegation', async () => {
  const { scope, mounted, registered } = fixture()
  await team.apply(scope)
  assert.deepEqual(mounted, ['dsh-super-agent-team'])
  assert(registered.has('main/dsh-super-agent-team'))
  assert(registered.has('trigger/sat-bot'))
  assert(registered.has('conversation.session.header.actions/sat-send-to-team'))
  assert(!registered.has('trigger/sat-thread'))
  assert(!registered.has('trigger/bridge-live'))
  assert(!registered.has('conversation.hero.options/super-agent-kernel'))
  assert(!scope.agentBridgeNavigation)
})

test('existing optional navigation does not change the slots or RPCs owned by Team', async () => {
  const standalone = fixture()
  const paired = fixture(true)
  const navigation = paired.scope.agentBridgeNavigation
  await team.apply(standalone.scope)
  await team.apply(paired.scope)
  assert.deepEqual(paired.registered, standalone.registered)
  assert.deepEqual(paired.mounted, standalone.mounted)
  assert.equal(paired.scope.agentBridgeNavigation, navigation)
})

test('optional UI navigation attaches and detaches without reloading the Team workspace', async () => {
  const c = new Context()
  const navigation = optionalClient(c, 'agentBridgeNavigation', (child) => child.agentBridgeNavigation)
  assert.equal(navigation.read(), undefined)
  const pages: string[] = []
  const updates: boolean[] = []
  const off = navigation.subscribe(() => updates.push(!!navigation.read()))
  for (let attempt = 0; attempt < 2; attempt++) {
    const plugin = c.plugin({
      name: 'bridge-fixture',
      apply(scope) {
        scope.provide('agentBridgeNavigation', { open: (page) => pages.push(page) })
      },
    })
    await plugin
    await tick()
    const current = navigation.read()
    assert.ok(current)
    current.open(attempt ? 'history' : 'settings')
    await plugin.dispose()
    await tick()
    assert.equal(navigation.read(), undefined)
  }
  off()
  assert.deepEqual(updates, [true, false, true, false])
  assert.deepEqual(pages, ['settings', 'history'])
})
