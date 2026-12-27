// Only the host sees raw thread IDs, filesystem paths and process fingerprints.
export type LiveEngine = 'claude' | 'codex'
export type LivePeer = {
  id: string
  instance: string
  cwd: string
  name: string
  status: 'idle' | 'busy' | 'active' | 'waiting'
}
export type LiveProgress = 'sent' | 'queued' | 'waiting'
export type LiveResult = { phase: 'reply' | 'unknown' | 'rejected'; text: string }
export interface LiveAdapter {
  engine: LiveEngine
  discover(signal: AbortSignal): Promise<LivePeer[]>
  send(
    peer: LivePeer,
    text: string,
    signal: AbortSignal,
    progress: (phase: LiveProgress) => void,
  ): Promise<LiveResult>
}
