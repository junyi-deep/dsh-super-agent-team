import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import { setImmediate as tick } from 'node:timers/promises'
import { optionalClient } from '../src/client/client-state.ts'

// Load the actual entry points without launching an ACP process or a browser.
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
const [team, bridge] = await Promise.all([
  import('../src/client/index.tsx'),
  import('../src/client/bridge.tsx'),
]).finally(() => hooks.deregister())

function fixture() {
  const registered = new Set<string>()
  const mounted: string[] = []
  const pages: string[] = []
  const add = (key: string) => {
    assert.ok(!registered.has(key), 'duplicate UI registration ' + key)
    registered.add(key)
    return () => registered.delete(key)
  }
  const ctx = {
    inject(ids: string[], fn: (scope: Context) => void) {
      if (
        ids.some((id) =>
          ['configForms', 'locale', 'remote.schedule', 'uiConversation', 'agentBridgeNavigation'].includes(
            id,
          ),
        )
      )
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
      agentBridge: {},
      models: {},
      dshAcp: {},
    },
    layout: {
      selectPanel(id: string) {
        pages.push(id)
      },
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
  return { registered, mounted, pages, scope }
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

test('Bridge owns the native selector, sidebar status, delegation and import independently', async () => {
  const { scope, mounted, registered, pages } = fixture()
  await bridge.apply(scope)
  assert.deepEqual(mounted, ['dsh-agent-bridge'])
  assert(registered.has('main/dsh-agent-bridge'))
  assert(registered.has('sidebar.session.row.trailing/super-agent-logo'))
  assert(registered.has('conversation.hero.options/super-agent-kernel'))
  assert(registered.has('trigger/sat-thread'))
  assert(registered.has('trigger/bridge-live'))
  assert(registered.has('conversation.input.dock/bridge-live'))
  assert(!registered.has('trigger/sat-bot'))
  assert(!registered.has('conversation.session.header.actions/sat-send-to-team'))
  assert(!registered.has('main/dsh-super-agent-team'))
  scope.agentBridgeNavigation.open('history')
  assert.deepEqual(pages, ['dsh-agent-bridge'])
})

test('either client load order registers each slot once', async () => {
  for (const order of [
    [team, bridge],
    [bridge, team],
  ]) {
    const { scope, registered } = fixture()
    for (const plugin of order) await plugin.apply(scope)
    assert(registered.has('trigger/sat-bot') && registered.has('trigger/sat-thread'))
  }
})

test('optional UI navigation attaches and detaches without reloading the Team workspace', async () => {
  const c = new Context()
  const navigation = optionalClient(c, 'agentBridgeNavigation', (child) => child.agentBridgeNavigation)
  assert.equal(navigation.read(), undefined)
  const updates: boolean[] = []
  const off = navigation.subscribe(() => updates.push(!!navigation.read()))
  for (let attempt = 0; attempt < 2; attempt++) {
    const plugin = c.plugin({
      name: 'bridge-fixture',
      apply(scope) {
        scope.provide('agentBridgeNavigation', { open() {} })
      },
    })
    await plugin
    await tick()
    assert(navigation.read())
    await plugin.dispose()
    await tick()
    assert.equal(navigation.read(), undefined)
  }
  off()
  assert.deepEqual(updates, [true, false, true, false])
})
