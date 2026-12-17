import { BotChat, installBotChat, type BotChatHost } from './bot-chat.tsx'
import { createBotSchedules } from './bot-tasks.tsx'
import { installBots } from './bot-mention.tsx'
import { installThreads } from './threads.tsx'
import { ClaudeUsagePanel } from './claude-usage.tsx'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId, UsePanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-api-settings-controller/remote'
import { IconAction } from './glyph.tsx'
import { BlankLaunch } from './team-start.tsx'
import { PlanNotice } from './plan-notice.tsx'
import { renameSession } from './member.tsx'
import { Home, SidebarAgent, SidebarMark, boardView, homeId } from './home.tsx'
import { KernelPicker } from './kernel-picker.tsx'
import { installAcpLocale } from './acp-locale.tsx'
import { installEffortLocale } from './effort-locale.tsx'
import { installNativeCommands } from './native-commands.tsx'
import type {
  ISessions,
  SessionListState,
  SessionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {
  ConversationSessionSlotProps,
  ConversationSnapshot,
  ConversationStore,
  ConversationSessionInjected,
  ConversationSessionHeaderInjected,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { contribution } from '../shared/remote.ts'
import { names, engine } from '../shared/schema.ts'
import { ComposerFrame, SplitView, SessionTranscript } from './transcript.tsx'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Panel, type Adapter } from './panel.tsx'

// Provided by the client build. The settings namespace belongs to the
// embedded entry only. A standalone adapter mounts its own UI and RPC client.
declare function bundledAcp(): { inject: string[]; apply(ctx: Context): Promise<() => Promise<void>> }

export const name = 'super-agent-team-client'
export const inject = ['slots', 'remote', 'uiWorkspace', 'sessions', 'uiSession']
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
  ctx.inject(['remote.superAgentTeam'], (scope) => {
    const remote = scope.remote.superAgentTeam
    installNativeCommands(scope, remote)
    installThreads(scope, remote)
    installBots(scope, remote)
    installBotChat(scope)
    const schedules = createBotSchedules(scope)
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
    let acp: Adapter | undefined
    const listeners = new Set<() => void>()
    const subscribe = (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    const publish = (next?: Adapter) => {
      acp = next
      for (const listener of listeners) listener()
    }
    scope.inject(['remote.dshAcp'], (child) => {
      const service = (child.remote as unknown as { dshAcp: Adapter }).dshAcp
      publish(service)
      child.effect(() => () => {
        if (acp === service) publish()
      })
    })
    const adapter = () => acp
    let catalog: import('./panel.tsx').Props['catalog'] = async () => []
    scope.inject(['remote.models'], (child) => {
      catalog = async () => {
        const result = await child.remote.models.catalog()
        return result.ok ? result.value.groups : []
      }
      child.effect(() => () => {
        catalog = async () => []
      })
    })
    // Session scopes may mount after the workspace changes. Consume a jump in
    // the destination header, where DSH's own view selector is available.
    type Jump = { sid: string; team?: string; launch?: boolean; focus?: import('./panel.tsx').DeskFocus }
    let jump: Jump | undefined
    let boardTarget: Jump | undefined
    const changes = new Set<() => void>()
    const observe = (fn: () => void) => {
      changes.add(fn)
      return () => {
        changes.delete(fn)
      }
    }
    const useJump = (sid: string) =>
      useSyncExternalStore(observe, () => (jump?.sid === sid ? jump : undefined))
    function useStart(sessionId: ConversationSessionSlotProps['sessionId']) {
      const inserted = useRef<{ sid: string; prefix: string } | undefined>(undefined)
      return (prefix: string) => {
        const ctx = (scope.sessions as unknown as ISessions).scope(sessionId)
        if (!ctx) return false
        const input = ctx.get('conversation')?.input.for(ctx)
        if (!input) return false
        const state = input.state.getSnapshot()
        const generated =
          inserted.current && inserted.current.sid === sessionId && state.draft === inserted.current.prefix
        if ((!generated && state.draft.trim()) || state.phase !== 'plain' || state.attachmentIds.length) {
          input.focus()
          return false
        }
        input.setDraft(prefix)
        inserted.current = { sid: sessionId, prefix }
        input.focus()
        return true
      }
    }
    const showLaunch = (sid?: string) => {
      jump = sid ? { sid, launch: true } : undefined
      boardTarget = undefined
      for (const notify of changes) notify()
    }
    const navigate = (sid: string, team?: string, launch?: boolean, focus?: Jump['focus']) => {
      jump = { sid, team, launch, focus }
      boardTarget = team ? jump : undefined
      open(sid)
      for (const notify of changes) notify()
    }
    scope.slots.inject('sidebar.panellist', () =>
      scope.slots.register(
        { name: 'sidebar.panellist', id: homeId, order: 1, label: () => 'Agent 团队' },
        SidebarMark,
      ),
    )
    scope.inject(['remote.models'], (child) =>
      child.slots.inject('main', () =>
        child.slots.register(
          {
            name: 'main',
            key: homeId as MainPanelId,
            children: { 'sat.bot.conversation': { kind: 'single', scope: 'session' } },
          },
          function TeamHome({ usePanelInfo, ...host }: { usePanelInfo: UsePanelInfo } & BotChatHost) {
            return (
              <Home
                usePanelInfo={usePanelInfo}
                schedules={schedules}
                chat={(sid) => (
                  <BotChat key={sid} sid={sid} sessions={scope.sessions as unknown as ISessions} {...host} />
                )}
                rename={(sid, title) => renameSession(scope.sessions as unknown as ISessions, sid, title)}
                subscribe={subscribe}
                adapter={adapter}
                remote={remote}
                catalog={() => child.remote.models.catalog()}
                open={navigate}
                startSession={() => child.uiWorkspace.startSession()}
              />
            )
          },
        ),
      ),
    )
    scope.slots.inject('conversation.hero.options', () =>
      scope.slots.register(
        { name: 'conversation.hero.options', id: 'sat-start', order: -90 },
        function Start({ sessionId, useSession, useAccess }: PropsRuntime<'conversation.hero.options'>) {
          const available = useSession(
            (s: SessionSnapshot) => s.blank && !s.running && !s.subagent && !s.removed,
          )
          const allowed = useAccess('session/selectModel')
          const expanded = !!useJump(sessionId)?.launch
          if (!available || !allowed) return null
          return (
            <div className="sat sat-launch-toggle">
              <IconAction
                name="graph"
                label={expanded ? '收起编队选项' : '用当前内核发起编队'}
                aria-expanded={expanded}
                onClick={() => showLaunch(expanded ? undefined : sessionId)}
              />
            </div>
          )
        },
      ),
    )
    scope.slots.inject('conversation.input.dock', () =>
      scope.slots.register(
        { name: 'conversation.input.dock', id: 'sat-planning-result', order: 30 },
        function Receipt({
          sessionId,
          useSession,
          useConversation,
        }: PropsRuntime<'conversation.input.dock'>) {
          const running = useSession((s: SessionSnapshot) => s.running)
          const blank = useSession((s: SessionSnapshot) => s.blank && !s.awaitingFirstTurn)
          const target = useJump(sessionId)
          const start = useStart(sessionId)
          const onBoard = useConversation((s: ConversationSnapshot) => s.activeTargets.has(boardView))
          if (blank && !running && target?.launch)
            return <BlankLaunch key={sessionId} start={start} close={() => showLaunch()} />
          return (
            <PlanNotice
              key={sessionId}
              start={start}
              remote={remote}
              sid={sessionId}
              running={running}
              onBoard={onBoard}
              open={navigate}
            />
          )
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
                  sid={sessionId}
                  blank={blank}
                  locked={locked}
                  actions={{
                    remote,
                    open,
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
                  adapter={adapter}
                  directory={child.modelDirectories.directoryFor(sessionId)}
                />
              )
            },
          ),
        )
      }
    })
    const open = (id: string) =>
      scope.uiWorkspace.openSession(id as Parameters<typeof scope.uiWorkspace.openSession>[0])
    scope.slots.inject('conversation.hero.frame', () =>
      scope.slots.register(
        { name: 'conversation.hero.frame', id: 'super-agent-transcript', order: -100 },
        ComposerFrame,
      ),
    )
    // Share DSH's exact per-session store handle, the same way the native
    // header and session do. Do not persist a second copy of the input.
    scope.slots.inject('conversation.view', () =>
      scope.slots.inject('conversation.session.header.actions', () => {
        const owner = scope.slots.entriesOfSlot('conversation.session')[0]
        if (!owner?.store || !owner.inject) return () => {}
        const injectSession = owner.inject as unknown as (
          id: ConversationSessionSlotProps['sessionId'],
          actions: ConversationSessionSlotProps['actions'],
        ) => ConversationSessionInjected
        const header = scope.slots.entriesOfSlot('conversation.session.header')[0]
        const injectHeader = header?.inject as unknown as
          | ((
              id: ConversationSessionSlotProps['sessionId'],
              actions: ConversationSessionSlotProps['actions'],
            ) => ConversationSessionHeaderInjected)
          | undefined
        return scope.slots.register(
          {
            name: 'conversation.session.header.actions',
            id: 'super-agent-transcript',
            order: 27,
            store: owner.store as ConversationStore,
            inject: (id, actions) => ({
              bindDraftPersistence: injectSession(id, actions).bindDraftPersistence,
            }),
          },
          function Transcript(
            props: PropsRuntime<'conversation.session.header.actions'> &
              PropsRenderFactories &
              Pick<ConversationSessionSlotProps, 'useStore' | 'actions' | 'bindDraftPersistence'>,
          ) {
            const target = useJump(props.sessionId)
            const blank = props.useSession((s: SessionSnapshot) => s.blank)
            useLayoutEffect(() => {
              if (!target || jump !== target || blank || target.launch) return
              const view = target.team === undefined ? 'chat' : boardView
              const select = injectHeader?.(props.sessionId, props.actions).selectView
              if (select) select(view)
              else props.actions.setView(view)
              jump = undefined
            }, [target, props.sessionId, props.actions, blank])
            return <SessionTranscript key={props.sessionId} {...props} />
          },
        )
      }),
    )
    scope.slots.inject('conversation.view', () =>
      scope.slots.register(
        { name: 'conversation.view', id: 'super-agent-team', order: 27, label: () => '编排' },
        function View({ sessionId, useSession }: PropsRuntime<'conversation.view'>) {
          const running = useSession(
            (s: SessionSnapshot) => s.running || s.awaitingFirstTurn || s.pendingSubmissions.length > 0,
          )
          const failed = useSession((s: SessionSnapshot) => !!s.promptError || !!s.lastAgentError)
          const target = useSyncExternalStore(observe, () =>
            boardTarget?.sid === sessionId ? boardTarget : undefined,
          )
          useLayoutEffect(() => {
            if (target && target === boardTarget) boardTarget = undefined
          }, [target])
          const start = useStart(sessionId)
          return (
            <SplitView key={sessionId} sessionId={sessionId} running={running} failed={failed}>
              <Panel
                initialTeam={target?.team}
                initialFocus={target?.focus}
                openTeam={navigate}
                catalog={catalog}
                decisionHost={{
                  sessions: scope.sessions as unknown as ISessions,
                  pending: scope.uiSession.pendingInteractions,
                  owner: sessionId,
                }}
                start={start}
                key={sessionId}
                sid={sessionId}
                remote={remote}
                open={navigate}
              />
            </SplitView>
          )
        },
      ),
    )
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
              {names[engine(m?.provider ?? '')]} · {m?.model ?? '默认模型'}
            </span>
          )
        },
      ),
    )
  })
}
