// A real Loader entry keeps volatile settings, cleanup and profile editing under
// DSH control. Typert scans by entry name, so register the upstream descriptors
// explicitly while our entry owns the adapter.
import type {} from '@deepseek-ai/dsh-config-editor'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { probeQueue } from '../shared/probes.ts'
import { checkBridgeMigration } from './bridge-migration.ts'
import { scanAgents, profileEngine } from './local-agents.ts'
import { commandScope, defaultAgents, launchAgent, seedAgents } from './acp-defaults.ts'
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-typert-registry'
import * as adapter from '#sat-acp'
import { TYPERT } from '#sat-acp-typert'

export { Config } from '#sat-acp'
declare module '@deepseek-ai/cordis' {
  interface Context {
    satLocalAgents: {
      scan: () => ReturnType<typeof scanAgents>
      kind(id: string): ReturnType<typeof profileEngine> | undefined
      commandScope(id: string): ReturnType<typeof commandScope>
    }
  }
}
export const name = 'sat-acp'
export const inject = [...adapter.inject, 'typert']
export async function apply(ctx: Context, config: Parameters<typeof adapter.apply>[1]) {
  const entry = ctx.fiber.entry
  const configured = Object.hasOwn(entry?.options.config ?? {}, 'agents')
  const profile = ctx.get('profileContext' as never, false) as
    { patchPath?: string; home?: string } | undefined
  const home = ctx.get('dshHomePath' as never, false) as ((dir: string) => string) | undefined
  if (ctx.get('dshAcp' as never, false)) throw Error('检测到运行中的 ACP 适配器，已停止重复注册。')
  let bootstrap = checkBridgeMigration(profile, home?.('dsh-acp'), configured) === 'unused-defaults'
  const initial = config.agents.get()
  if (configured) {
    const raw = entry?.options.config?.agents
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).length !== Object.keys(initial).length ||
      Object.keys(raw).some((id) => !Object.hasOwn(initial, id))
    )
      throw Error('Agent Bridge 未能完整读取已有配置，请核对 sat-acp 的 agents。')
  }
  ctx.provide('satLocalAgents', {
    scan: () => scanAgents(config.agents.get()),
    commandScope: (id) => {
      const profiles = config.agents.get()
      return Object.hasOwn(profiles, id) ? commandScope(id, profiles[id]!) : undefined
    },
    kind: (id) => {
      const profiles = config.agents.get()
      return Object.hasOwn(profiles, id) ? profileEngine(id, profiles[id]!) : undefined
    },
  })
  ctx.effect(() => ctx.typert.register(TYPERT as Parameters<typeof ctx.typert.register>[0]))
  await adapter.apply(ctx, {
    ...config,
    agents: {
      get: () => {
        const agents = config.agents.get()
        // The adapter synchronizes IDs before ConfigEditor persists the first
        // edit. An interim empty list would retire the other profile's IDs.
        if (Object.hasOwn(entry?.options.config ?? {}, 'agents') || Object.keys(agents).length)
          bootstrap = false
        if (bootstrap)
          return Object.fromEntries(
            Object.entries(defaultAgents()).map(([id, agent]) => [
              id,
              launchAgent({ args: [], env: {}, ...agent }),
            ]),
          )
        return Object.fromEntries(Object.entries(agents).map(([id, agent]) => [id, launchAgent(agent)]))
      },
    },
  })

  let active = true
  ctx.effect(() => () => {
    active = false
  })
  // The first profile edit is volatile. Wait for it before reading the live
  // entries. DSH and Settings share the adapter's keyed, time-limited probes.
  async function warmup() {
    if (!active) return
    const local = await scanAgents(config.agents.get())
    await probeQueue(
      local.filter((row) => row.found),
      async ({ id }) => {
        const provider = 'acp-' + id
        if (!ctx.llm.listProviders().some((item) => item.id === provider)) return
        await ctx.llm.listModels(provider).catch(() => undefined)
      },
      () => active,
    )
  }
  const ready = ctx[Context.root].loader.await()
  if (entry && !configured) {
    ctx.inject(['configEditor'], (scope) => {
      let editing = true
      scope.effect(() => () => {
        editing = false
      })
      void ready
        .then(async () => {
          if (!editing) return
          await scope.configEditor.edit(entry, seedAgents)
          await warmup()
        })
        .catch(() => {
          if (editing) scope.logger.warn('无法初始化外部内核。请检查 DSH 配置是否可写。')
        })
    })
  } else {
    void ready.then(warmup).catch(() => {
      if (active) ctx.logger.warn('外部内核自动检查失败，可在设置中重新扫描。')
    })
  }
}
