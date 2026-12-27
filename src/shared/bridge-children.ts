import { z } from 'zod'

// Session ids in ACP are opaque, transport-scoped values. Only the local,
// root-bound handle and a published DSH one-shot id can cross the RPC boundary.
export const bridgeChild = z.strictObject({
  id: z.string(),
  parentId: z.string().optional(),
  sessionId: z.string().optional(),
  title: z.string(),
  task: z.string(),
  engine: z.enum(['claude', 'codex']),
  state: z.enum(['running', 'waiting', 'cancelling', 'completed', 'failed', 'cancelled', 'interrupted']),
  canCancel: z.boolean(),
  startedAt: z.number(),
  updatedAt: z.number(),
  messages: z.array(
    z.strictObject({
      role: z.enum(['user', 'assistant', 'tool']),
      text: z.string(),
      status: z.string().optional(),
    }),
  ),
})
export type BridgeChild = z.infer<typeof bridgeChild>
declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeChildren: {
      list(sid: string): Promise<BridgeChild[]>
      cancel(sid: string, id: string): Promise<boolean>
    }
  }
}
