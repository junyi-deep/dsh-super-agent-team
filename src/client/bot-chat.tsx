import type { Context } from '@deepseek-ai/cordis'
import type {
  ISessions,
  SessionReference,
  SessionSnapshot,
} from '@deepseek-ai/dsh-api-session-controller/client'
import type { ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {
  PropsRenderFactories,
  PropsRenderSlots,
  PropsRuntime,
} from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useState } from 'react'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    superAgentChat: unknown
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'sat.bot.conversation': { kind: 'single'; scope: 'session' }
  }
}

// Override this occurrence only. Changing the session's selected view here
// would also change the user's Chat / Trace / Team tab on the workspace page.
function ChatView({ renderSlot }: ConversationViewsProps) {
  return <>{renderSlot('conversation.session', { view: 'chat' })}</>
}

const slots = { views: ChatView }
const embedded = {
  variant: 'embedded' as const,
  phase: 'active' as const,
  hero: false,
  onWorkspaceSelected: async () => {},
}

function Conversation({
  useSession,
  renderFactorySlot,
}: PropsRuntime<'sat.bot.conversation'> & PropsRenderFactories) {
  const unavailable = useSession((s: SessionSnapshot) => s.removed || !!s.subagent || s.openState === 'error')
  if (unavailable)
    return (
      <p className="sat-chat-status" role="status">
        主控会话不可用
      </p>
    )
  return <>{renderFactorySlot('conversation.content', embedded, { slots })}</>
}

export function installBotChat(ctx: Context) {
  ctx.slots.inject('sat.bot.conversation', () =>
    ctx.slots.register({ name: 'sat.bot.conversation' }, Conversation),
  )
}

export type BotChatHost = PropsRenderSlots<'sat.bot.conversation'>

export function BotChat({
  sessions,
  sid,
  SessionProvider,
  renderSlot,
}: BotChatHost & { sessions: ISessions; sid: string }) {
  const [reference, setReference] = useState<SessionReference>()
  const [attempt, retry] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    let ref: SessionReference | undefined
    setReference(undefined)
    setFailed(false)
    try {
      const target = sid as SessionReference['sessionId']
      ref = sessions.retain(target, { source: 'superAgentChat', facets: { conversation: true } })
      void ref.ready.then(
        (binding) => {
          // A host refusal settles the open attempt with openState=error,
          // whereas a disposed reference rejects it. Never show a blank
          // composer for a target whose history couldn't be opened.
          if (!current) return
          if (binding.session.getSnapshot().openState === 'error') setFailed(true)
          else setReference(ref)
        },
        () => {
          if (current) setFailed(true)
        },
      )
    } catch {
      setFailed(true)
    }
    return () => {
      current = false
      ref?.release()
    }
  }, [sessions, sid, attempt])

  // Never let a late open (or the render before the effect runs) expose
  // another leader's composer under the newly selected name.
  return (
    <div className="sat-bot-chat">
      {failed ? (
        <div className="sat-chat-status" role="alert">
          无法打开主控会话
          <button type="button" onClick={() => retry((n) => n + 1)}>
            重试
          </button>
        </div>
      ) : reference?.sessionId === sid ? (
        <SessionProvider key={sid} session={reference}>
          {renderSlot('sat.bot.conversation', {})}
        </SessionProvider>
      ) : (
        <p className="sat-chat-status" role="status">
          正在打开会话…
        </p>
      )}
    </div>
  )
}
