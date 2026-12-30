// Shipped alongside the generated ESM. Never edit a profile, its dependency
// tree or its lock file. Keep all writes reversible and scoped to this load.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as methods from './standalone-methods.mjs'

const packageName = '@zaimokuza/dsh-acp-adapter'
const supported = new Set(['0.4.0-rc.1.4'])

export function matches(fn, expected) {
  return (
    typeof fn === 'function' &&
    createHash('sha256')
      .update(Function.prototype.toString.call(fn).replaceAll('\r\n', '\n'))
      .digest('hex') === expected
  )
}

function install(target, key, fn) {
  const old = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, writable: true, value: fn })
  return () => {
    if (target[key] !== fn) return
    if (old) Object.defineProperty(target, key, old)
    else delete target[key]
  }
}

export async function prepare(dir, registry) {
  const require = createRequire(join(dir, 'package.json'))
  const file = require.resolve(packageName + '/package.json')
  const pkg = require(file)
  if (
    pkg.name !== packageName ||
    !supported.has(pkg.version) ||
    typeof registry?.probeCacheFor !== 'function'
  )
    throw Error('unsupported-standalone')
  const root = dirname(file)
  // Keep peer identity and module resolution anchored to the installed adapter.
  // Its DSH dependencies need not be hoisted next to the generated companion.
  const adapter = createRequire(file)
  const implementations = {}
  const classes = {}
  for (const key of ['prompt', 'executionStream', 'probeAndCache', 'acceptNotification']) {
    const spec = methods[key]
    const url = pathToFileURL(join(root, spec.file))
    const original = await import(url.href)
    const type = original[spec.type]
    if (!matches(type?.prototype?.[key], spec.hash)) {
      // Some early installs already addressed Claude's duplicated handback.
      // Leave any custom child projector intact.
      if (key === 'acceptNotification') continue
      throw Error('incompatible-' + key)
    }
    classes[key] = type
    const load = (name) =>
      import(
        name.startsWith('.')
          ? new URL(name, url).href
          : name.startsWith('node:')
            ? name
            : pathToFileURL(adapter.resolve(name)).href
      )
    implementations[key] = await spec.bind(original, load, implementations.prompt)
  }
  return function activate() {
    const restore = []
    const profiles = new WeakSet()
    const attach = (provider) => {
      if (!provider.startsWith('acp-')) return false
      const profile = registry.probeCacheFor(provider.slice(4))
      if (!(profile instanceof classes.executionStream)) return false
      if (profiles.has(profile)) return profile.executionStream === run
      if (profile.executionStream !== classes.executionStream.prototype.executionStream) return false
      restore.push(install(profile, 'executionStream', run))
      profiles.add(profile)
      return true
    }
    // Dispatch only SAT-tagged inputs to the companion method. The original
    // step-admission proof inside the method still selects the current turn.
    function run(options, ...rest) {
      const active = options.messages?.findLast((m) => m.source?.kind === 'user')
      const use = active?.source?.rpcId?.startsWith('sat-command-')
      return (use ? implementations.executionStream : classes.executionStream.prototype.executionStream).call(
        this,
        options,
        ...rest,
      )
    }
    try {
      const original = classes.probeAndCache.prototype.probeAndCache
      restore.push(
        install(classes.probeAndCache.prototype, 'probeAndCache', function (provider, ...rest) {
          const profile = registry.probeCacheFor(provider.slice(4))
          const ours = profile?.models?.probeGeneration?.probe === this
          return (ours ? implementations.probeAndCache : original).call(this, provider, ...rest)
        }),
      )
      if (classes.acceptNotification)
        restore.push(
          install(
            classes.acceptNotification.prototype,
            'acceptNotification',
            implementations.acceptNotification,
          ),
        )
      for (const provider of registry.registeredProviders?.() ?? []) {
        const profile = registry.probeCacheFor(provider.slice(4))
        if (
          profile?.models?.probeGeneration?.probe?.probeSnapshot?.(provider)?.result?.agentInfo?.name ===
          'OpenCode'
        )
          profile.models.probeGeneration.probe.invalidateProbe(provider)
      }
      const dispose = () => {
        for (const undo of restore.splice(0).reverse()) undo()
      }
      return { attach, dispose }
    } catch (e) {
      for (const undo of restore.reverse()) undo()
      throw e
    }
  }
}
