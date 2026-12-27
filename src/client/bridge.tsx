import { commandToken } from '../shared/native-command.ts'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { installThreads } from './threads.tsx'
import { installLive } from './live.tsx'
import { ClaudeUsagePanel } from './claude-usage.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId, PanelInfo, UsePanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-api-settings-controller/remote'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  ISessions,
  SessionListState,
  SessionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import { createPortal } from 'react-dom'
import { useCallback, useState, useId } from 'react'
import { KernelPicker } from './kernel-picker.tsx'
import { installAcpLocale } from './acp-locale.tsx'
import { installEffortLocale } from './effort-locale.tsx'
import { installNativeCommands } from './native-commands.tsx'
import { bundleName, contribution } from '../shared/bridge-remote.ts'
import { names, engine, type Engine } from '../shared/schema.ts'
import { Navigation, SidebarTip } from './navigation.tsx'
import { AgentIcon } from './icons.tsx'
import { HistoryImport } from './history.tsx'
import { Settings } from './settings.tsx'
import { clientValue, optionalClient } from './client-state.ts'
import { kernelName, type Adapter } from './kernels.ts'

// DSH unmounts row.leading whenever the row has a status. The trailing slot
// stays mounted even on hover, so use it only as a row-local anchor. Keep
// the original status, its accessible labels and other decorations intact.
export function SidebarAgent({ sessionId, agent }: { sessionId: string; agent: Engine }) {
  const [cell, setCell] = useState<HTMLSpanElement | null>(null)
  const locate = useCallback(
    (anchor: HTMLSpanElement | null) => {
      if (!anchor) return
      const row = anchor.closest('[role="treeitem"][data-row-key]')
      const head = row?.getAttribute('data-row-key') === 'session:' + sessionId && row.firstElementChild
      setCell(head instanceof HTMLSpanElement && !head.contains(anchor) ? head : null)
    },
    [sessionId],
  )
  const mark = (
    <span className="sat-session-agent" role="img" aria-label={names[agent]}>
      <AgentIcon agent={agent} />
    </span>
  )
  return (
    <>
      <span ref={locate} hidden />
      {cell && createPortal(mark, cell)}
    </>
  )
}

// Provided by the client build. The settings namespace belongs to the
// embedded entry only. A standalone adapter mounts its own UI and RPC client.
declare function bundledAcp(): { inject: string[]; apply(ctx: Context): Promise<() => Promise<void>> }

export const name = 'agent-bridge-client'
export const inject = ['slots', 'remote', 'uiWorkspace', 'sessions', 'layout']
export async function apply(ctx: Context) {
  await ctx.remote.$mount(contribution)
  installAcpLocale(ctx)
  installEffortLocale(ctx)
  ctx.inject(['configForms'], (scope) => {
    scope.effect(() =>
      scope.configForms.whileServed(['sat-acp'], () => {
        const fiber = scope.plugin(bundledAcp())
        return () => {
          void fiber.dispose()
        }
      }),
    )
  })
  ctx.inject(['remote.agentBridge'], (scope) => {
    const remote = scope.remote.agentBridge
    installNativeCommands(scope, remote)
    installThreads(scope, remote)
    installLive(scope, remote)
    const adapter = optionalClient(scope, 'remote.dshAcp', (child) => child.remote.dshAcp as Adapter)
    const open = (id: string) =>
      scope.uiWorkspace.openSession(id as Parameters<typeof scope.uiWorkspace.openSession>[0])
    scope.inject(['remote.models'], (child) => {
      const panel = bundleName as MainPanelId
      const pages = clientValue(0)
      child.slots.inject('sidebar.panellist', () =>
        child.slots.register(
          { name: 'sidebar.panellist', id: bundleName, order: 2, label: () => 'Agent 内核' },
          function Mark({ size }: { size: number }) {
            return (
              <SidebarTip size={size} label="设置默认内核、检测连接与导入会话">
                <svg
                  width={size}
                  height={size}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="5" y="5" width="14" height="14" rx="3" />
                  <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 10l2 2-2 2m4 0h2" />
                </svg>
              </SidebarTip>
            )
          },
        ),
      )
      child.slots.inject('main', () =>
        child.slots.register(
          { name: 'main', key: panel },
          function BridgeHome({ usePanelInfo }: { usePanelInfo: UsePanelInfo }) {
            const active = usePanelInfo((s: PanelInfo) => s.activePanelId === panel)
            const tab = pages.useValue()
            const id = useId()
            if (!active) return null
            return (
              <div className="sab-frame">
                <Navigation
                  title="Agent 内核"
                  labels={['内核设置', '历史会话']}
                  id={id}
                  tab={tab}
                  select={pages.publish}
                />
                <div
                  role="tabpanel"
                  id={id + 0}
                  aria-labelledby={id + 'tab0'}
                  hidden={tab !== 0}
                  tabIndex={0}
                >
                  <div className="sab sab-home">
                    {tab === 0 && (
                      <Settings
                        remote={remote}
                        adapter={adapter.read}
                        subscribe={adapter.subscribe}
                        catalog={() => child.remote.models.catalog()}
                      />
                    )}
                  </div>
                </div>
                <div
                  role="tabpanel"
                  id={id + 1}
                  aria-labelledby={id + 'tab1'}
                  hidden={tab !== 1}
                  tabIndex={0}
                >
                  <div className="sab sab-home sat-dashboard">
                    {tab === 1 && <HistoryImport remote={remote} open={open} />}
                  </div>
                </div>
              </div>
            )
          },
        ),
      )
      child.provide('agentBridgeNavigation', {
        open(page) {
          pages.publish(page === 'settings' ? 0 : 1)
          child.layout.selectPanel(panel)
        },
      })
    })
    scope.slots.inject('conversation.session.panel.section', () =>
      scope.slots.register(
        {
          name: 'conversation.session.panel.section',
          id: 'sat-claude-usage',
          order: 30,
          label: () => 'Token 用量 · Claude Code',
        },
        function Usage({
          sessionId,
          useSessions,
          useSession,
        }: PropsRuntime<'conversation.session.panel.section'>) {
          const selection = useSessions(
            (s: SessionListState) => s.byId[sessionId]?.projectionValues?.modelSelection,
          )
          const running = useSession((s: SessionSnapshot) => s.running)
          if ((selection?.lastUsed?.provider ?? selection?.next?.provider) !== 'acp-claude') return null
          return <ClaudeUsagePanel key={sessionId} remote={remote} sid={sessionId} running={running} />
        },
      ),
    )
    scope.inject(['modelDirectories'], (child) => {
      for (const name of ['conversation.hero.options', 'conversation.input.left'] as const) {
        const hero = name === 'conversation.hero.options'
        child.slots.inject(name, () =>
          child.slots.register(
            { name, id: 'super-agent-kernel', order: hero ? -100 : 1 },
            function Picker({ sessionId, useSession, useAccess }: PropsRuntime<typeof name>) {
              const subagent = useSession((s: SessionSnapshot) => s.subagent)
              const blank = useSession((s: SessionSnapshot) => s.blank)
              const locked = useSession(
                (s: SessionSnapshot) =>
                  s.removed || s.running || s.awaitingFirstTurn || s.pendingSubmissions.length > 0,
              )
              const allowed = useAccess('session/selectModel')
              if (subagent || !allowed || hero !== blank) return null
              return (
                <KernelPicker
                  key={sessionId}
                  settings={() => scope.get('agentBridgeNavigation', false)?.open('settings')}
                  sid={sessionId}
                  blank={blank}
                  locked={locked}
                  actions={{
                    remote,
                    open,
                    openChild(parent, childId) {
                      scope.uiWorkspace.openSession({
                        parentSessionId: parent as typeof sessionId,
                        childSessionId: childId as typeof sessionId,
                        mode: 'one-shot',
                      })
                    },
                    async compact(provider) {
                      const binding = (scope.sessions as unknown as ISessions).binding(sessionId)
                      const current = child.modelDirectories.directoryFor(sessionId).store.getSnapshot()
                      if (!binding || current.pending || current.current?.provider !== provider) return false
                      const confirmation = await remote.session({ action: 'read', sid: sessionId, provider })
                      if (
                        !confirmation.ok ||
                        !confirmation.value?.runtime?.compact ||
                        (scope.sessions as unknown as ISessions).binding(sessionId) !== binding ||
                        child.modelDirectories.directoryFor(sessionId).store.getSnapshot().current
                          ?.provider !== provider
                      )
                        return false
                      return (
                        await binding.session.prompt(
                          [{ type: 'text', text: commandToken(provider, 'compact') }],
                          'queue',
                          undefined,
                          ('sat-command-' + crypto.randomUUID()) as SessionRequestId,
                        )
                      ).ok
                    },
                    quote(text) {
                      const local = (scope.sessions as unknown as ISessions).scope(sessionId)
                      const input = local?.get('conversation')?.input.for(local)
                      if (!input?.insertQuote(text)) return false
                      input.focus()
                      return true
                    },
                    insert(ref) {
                      const local = (scope.sessions as unknown as ISessions).scope(sessionId)
                      const input = local?.get('conversation')?.input.for(local)
                      if (!input?.addReferences([ref])) return false
                      input.focus()
                      return true
                    },
                  }}
                  adapter={adapter.read}
                  directory={child.modelDirectories.directoryFor(sessionId)}
                />
              )
            },
          ),
        )
      }
    })
    scope.slots.inject('sidebar.session.row.trailing', () =>
      scope.slots.register(
        { name: 'sidebar.session.row.trailing', id: 'super-agent-logo', order: 10 },
        function Logo({ sessionId, useSessions }: PropsRuntime<'sidebar.session.row.trailing'>) {
          const provider = useSessions(
            (s: SessionListState) => s.byId[sessionId]?.projectionValues?.modelSelection?.next?.provider,
          )
          return <SidebarAgent sessionId={sessionId} agent={engine(provider ?? '')} />
        },
      ),
    )
    scope.slots.inject('sidebar.session.row.hover', () =>
      scope.slots.register(
        { name: 'sidebar.session.row.hover', id: 'super-agent-label', order: 10 },
        function Label({ sessionId, useSessions }: PropsRuntime<'sidebar.session.row.hover'>) {
          const m = useSessions(
            (s: SessionListState) => s.byId[sessionId]?.projectionValues?.modelSelection?.next,
          )
          return (
            <span>
              {kernelName(m?.provider ?? '')} · {m?.model ?? '默认模型'}
            </span>
          )
        },
      ),
    )
  })
}
