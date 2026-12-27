import type {} from '@deepseek-ai/cordis'

export type BridgeRuntimeView = {
  turn: 'idle' | 'running' | 'stopping' | 'cancelled' | 'finished' | 'unknown'
  followup: 'none' | 'injecting' | 'injected' | 'promptRequired' | 'unknown'
  steering: boolean
  compact: boolean
  usage?: { used: number; size: number }
  compaction?: 'running' | 'completed' | 'failed'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeRuntime: {
      read(sid: string, provider: string): BridgeRuntimeView | null
    }
  }
}
