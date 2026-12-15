import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-api-settings-controller/remote'
import { Settings } from './settings.tsx'
import { KernelPicker } from './kernel-picker.tsx'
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
  ConversationStore,
  ConversationSessionInjected,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { contribution } from '../shared/remote.ts'
import { names, engine } from '../shared/schema.ts'
import { AgentIcon } from './icons.tsx'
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
    scope.inject(['remote.models'], (child) =>
      child.slots.inject('settings.section', () =>
        child.slots.register(
          {
            name: 'settings.section',
            id: 'dsh-super-agent-team',
            order: 75,
            label: () => 'Super Agent Team',
          },
          () => (
            <Settings
              subscribe={subscribe}
              adapter={adapter}
              remote={remote}
              catalog={() => child.remote.models.catalog()}
            />
          ),
        ),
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
          const start = (team?: string, mission?: string) => {
            const ctx = (scope.sessions as unknown as ISessions).scope(sessionId)
            if (!ctx) return false
            const input = ctx.get('conversation')?.input.for(ctx)
            if (!input) return false
            const state = input.state.getSnapshot()
            if (state.draft.trim() || state.phase !== 'plain' || state.attachmentIds.length) {
              input.focus()
              return false
            }
            input.setDraft(
              (team ? '编排：【' + team + '】' : '编排：') +
                (mission ? '补充【' + mission.slice(0, 8) + '】：' : ''),
            )
            input.focus()
            return true
          }
          return (
            <SplitView key={sessionId} sessionId={sessionId} running={running} failed={failed}>
              <Panel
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
                open={open}
              />
            </SplitView>
          )
        },
      ),
    )
    scope.slots.inject('sidebar.session.row.leading', () =>
      scope.slots.register(
        { name: 'sidebar.session.row.leading', id: 'super-agent-logo', order: 10 },
        function Logo({ sessionId, useSessions }: PropsRuntime<'sidebar.session.row.leading'>) {
          const provider = useSessions(
            (s: SessionListState) => s.byId[sessionId]?.projectionValues?.modelSelection?.next?.provider,
          )
          const e = engine(provider ?? '')
          return (
            <span title={names[e]} style={{ display: 'flex', width: 16, height: 16 }}>
              <AgentIcon agent={e} />
            </span>
          )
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
