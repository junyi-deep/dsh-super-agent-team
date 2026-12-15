import type { Context } from '@deepseek-ai/cordis'

interface Standalone {
  satNativeCommands?: number
  resolved?: { registry?: unknown }
}
type Support = { attach(provider: string): boolean; dispose(): void }
declare module '@deepseek-ai/cordis' {
  interface Context {
    satCommandSupport: Support
  }
}

const service = (ctx: Context) => ctx.get('dshAcp' as never, false) as Standalone | undefined

export function supportsNativeCommands(ctx: Context, provider: string) {
  if (service(ctx)?.satNativeCommands === 1) return true
  return ctx.get('satCommandSupport', false)?.attach(provider) === true
}

export function watchStandalone(ctx: Context) {
  ctx.inject(['dshAcp' as never], (scope) => {
    const acp = service(scope)
    if (!acp || acp.satNativeCommands === 1) return
    const profile = scope.get('profileContext' as never, false) as { dir: string } | undefined
    if (!profile?.dir) return
    let stopped = false
    let support: Support | undefined
    scope.effect(() => () => {
      stopped = true
      support?.dispose()
    })
    void (async () => {
      const { prepare } = await import(new URL('../acp/standalone.mjs', import.meta.url).href)
      const activate: () => Support = await prepare(profile.dir, acp.resolved?.registry)
      if (stopped) return
      support = activate()
      scope.provide('satCommandSupport', support)
      scope.logger.info('已启用独立 ACP 的内核命令兼容支持')
    })().catch((error) => {
      support?.dispose()
      if (!stopped)
        scope.logger.warn(
          '独立 ACP 未通过兼容检查，保留原功能。',
          error instanceof Error ? error.message : 'unavailable',
        )
    })
  })
}
