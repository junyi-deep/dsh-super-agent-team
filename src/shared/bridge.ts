import type { Engine } from './schema.ts'

// This contract lives in the local Cordis scope. Client remotes and external
// transports never receive the permission journal, runtime config or binding IDs.
export type TurnVerdict = 'verified' | 'failed' | 'cancelled' | 'unknown'
export interface AgentBridgeV1 {
  readonly version: 1
  describe(provider: string): { engine: Exclude<Engine, 'dsh'> } | undefined
  resolveSelection(provider: string, models: readonly string[], preference?: string): string | undefined
  canDispatch(provider: string, sessionId: string): Promise<boolean>
  verifyTurn(sessionId: string, messageId: string, provider: string): Promise<TurnVerdict>
  syncChildren(sessionId: string): Promise<void>
}
declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeV1: AgentBridgeV1
  }
}
