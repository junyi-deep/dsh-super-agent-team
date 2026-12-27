import type { Context } from '@deepseek-ai/cordis'
import type { CommandClaim, InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions, SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type {} from '@zaimokuza/dsh-acp-adapter/remote'
import type { BridgeRemote } from '../shared/bridge-remote.ts'
import { engine } from '../shared/schema.ts'
import { commandToken, nativeSpelling, parseToken } from '../shared/native-command.ts'
import { kernelName } from './kernels.ts'
import { AgentIcon } from './icons.tsx'
import { directoryFor, searchCommands, type NativeEntry } from './native-directory.ts'

const refused = (text: string) => ({ kind: 'error' as const, text })
const changed = '会话或内核已切换，请删除命令标签并重新选择。'

export function installNativeCommands(ctx: Context, remote: BridgeRemote) {
  ctx.inject(['inputTriggers', 'modelDirectories', 'remote.dshAcp', 'locale'], (scope) => {
    const sessions = scope.sessions as unknown as ISessions
    const acp = scope.remote.dshAcp
    const directory = (id: SessionId) => scope.modelDirectories.directoryFor(id)
    const current = (id: SessionId) => {
      const binding = sessions.binding(id)
      if (!binding || sessions.subagentAddress(id)) return
      const state = directory(id).store.getSnapshot()
      const provider = state.current?.provider
      if (!provider?.startsWith('acp-') || state.pending || state.status === 'selecting') return
      return { binding, provider }
    }
    const cache = new WeakMap<
      SessionBinding,
      { provider: string; until: number; items: Promise<NativeEntry[]> }
    >()
    const read = (binding: SessionBinding, provider: string, fresh = false) => {
      const prior = cache.get(binding)
      if (!fresh && prior?.provider === provider && prior.until > Date.now()) return prior.items
      const sid = binding.sessionId
      const items = Promise.all([
        acp.agentSessionSnapshot(sid).catch(() => undefined),
        remote.commandPreview({ sid, provider }).catch(() => undefined),
      ]).then(([snapshot, local]) => {
        if (!local?.ok || !local.value) return []
        return directoryFor(
          sid,
          provider,
          snapshot?.ok ? snapshot.value : undefined,
          local.value,
          /^zh(?:-|$)/i.test(scope.locale.getLocale().active),
        )
      })
      cache.set(binding, { provider, until: Date.now() + 1500, items })
      return items
    }
    const claim = (id: SessionId, token: string, connection?: string): CommandClaim | undefined => {
      const route = parseToken(token)
      if (!route) return
      const { provider, name } = route
      return {
        name: token.slice(1),
        token: token + ' ',
        attachments: true,
        hint: kernelName(provider) + ' · ' + nativeSpelling(provider, name),
        async submit(args, actx, attachments) {
          const selected = current(id)
          if (
            !selected ||
            selected.provider !== provider ||
            sessions.sessionOf(actx) !== selected.binding.session
          )
            return refused(changed)
          try {
            const items = await read(selected.binding, provider, true)
            const now = current(id)
            if (
              !now ||
              now.provider !== provider ||
              now.binding !== selected.binding ||
              sessions.sessionOf(actx) !== now.binding.session
            )
              return refused(changed)
            const item = items.find((x) => x.name === name)
            if (!item || (connection && connection !== item.connection))
              return refused('当前连接的命令目录已变化，请重新选择。')
            const text = token + (args ? ' ' + args : '')
            const requestId = ('sat-command-' + crypto.randomUUID()) as SessionRequestId
            const result = await now.binding.session.prompt(
              [{ type: 'text', text }, ...attachments],
              'queue',
              undefined,
              requestId,
            )
            return result.ok
              ? { kind: 'success' }
              : refused(result.error.message || '命令未发送，草稿已保留。')
          } catch {
            return refused('命令未发送，请检查内核连接。')
          }
        },
      }
    }
    const source: InputTriggerSource = {
      trigger: '/',
      name: 'sat-native-command',
      showGroupTitle: false,
      order: -1,
      async candidates({ sessionId }, { position, query, signal }) {
        if (position !== 'leading' || signal.aborted) return []
        const selected = current(sessionId)
        if (!selected) return []
        const { binding, provider } = selected
        const items = await read(binding, provider)
        const now = current(sessionId)
        if (signal.aborted || now?.binding !== binding || now.provider !== provider) return []
        const icon = () => <AgentIcon agent={engine(provider)} />
        const brand = kernelName(provider)
        return searchCommands(items, provider, query).map((item) => ({
          name: nativeSpelling(provider, item.name),
          icon,
          value: JSON.stringify([commandToken(provider, item.name), item.connection]),
          section: brand + (item.connection ? ' · 命令与技能' : ' · 本地预览'),
          description: [item.kind === 'skill' ? '技能' : '', item.inputHint, item.description]
            .filter(Boolean)
            .join(' · '),
        }))
      },
      onPick({ session, candidate }) {
        const selected = current(session.sessionId)
        if (!candidate.value) return 'handled'
        const [token, connection] = JSON.parse(candidate.value) as [string, string | null]
        const route = parseToken(token)
        if (!selected || !route || route.provider !== selected.provider) return 'handled'
        return { claim: claim(session.sessionId, token, connection ?? undefined)! }
      },
      async matchClaim({ sessionId }, token) {
        return claim(sessionId, token)
      },
      async matchEnter({ sessionId }, line) {
        const item = claim(sessionId, line.split(/\s/u, 1)[0]!)
        return item ? { claim: item } : undefined
      },
      lexicon: () => [],
      subscribeLexicon({ sessionId }, changed) {
        const binding = sessions.binding(sessionId)
        if (!binding || sessions.subagentAddress(sessionId)) return () => {}
        const store = directory(sessionId).store
        let provider = store.getSnapshot().current?.provider
        return store.subscribe(() => {
          const next = store.getSnapshot().current?.provider
          if (next !== provider) {
            provider = next
            cache.delete(binding)
            changed()
          }
        })
      },
    }
    scope.effect(() => scope.inputTriggers.registerSource(source))
  })
}
