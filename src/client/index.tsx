import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { contribution } from '../shared/remote.ts'
import { names, engine } from '../shared/schema.ts'
import { AgentIcon } from './icons.tsx'
import { Panel, type Adapter } from './panel.tsx'

export const name = 'super-agent-team-client'
export const inject = ['slots', 'remote', 'uiWorkspace']
export async function apply(ctx: Context) {
  await ctx.remote.$mount(contribution)
  ctx.inject(['remote.superAgentTeam'], (scope) => {
    const remote = scope.remote.superAgentTeam
    let acp: Adapter | undefined
    scope.inject(['remote.dshAcp'], (child) => {
      acp = (child.remote as unknown as { dshAcp: Adapter }).dshAcp
      child.effect(() => () => {
        acp = undefined
      })
    })
    const adapter = () => acp
    const open = (id: string) =>
      scope.uiWorkspace.openSession(id as Parameters<typeof scope.uiWorkspace.openSession>[0])
    scope.slots.inject('conversation.view', () =>
      scope.slots.register(
        { name: 'conversation.view', id: 'super-agent-team', order: 27, label: () => '编排' },
        function View({ sessionId }: PropsRuntime<'conversation.view'>) {
          return <Panel adapter={adapter} key={sessionId} sid={sessionId} remote={remote} open={open} />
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
          const m = useSessions((s: SessionListState) => s.byId[sessionId]?.projectionValues?.modelSelection?.next)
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
