import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { z } from 'zod'
import { visibleText } from './history-files.ts'
import { deliveryText } from './runtime.ts'

const marker = z.object({
  kind: z.literal('dsh-acp'),
  version: z.literal(1),
  ownerDshSessionId: z.string(),
  agentSessionId: z.string(),
  committedPromptOrdinal: z.int().positive(),
  bindingEpoch: z.int(),
  profileGeneration: z.int(),
  launchFingerprint: z.string().min(1),
  historyForkPoint: z
    .union([
      z.object({ kind: z.literal('cursor'), cursorId: z.string().min(1) }),
      z.object({ kind: z.literal('codex-message'), messageId: z.string().min(1) }),
    ])
    .optional(),
})
export type NativeJournal = {
  recoverySnapshot(
    sid: string,
  ): Promise<{ kind: string; provider?: string; dshSessionId: string; acpSessionId?: string }>
  backendOf(sid: string): Promise<{ state: string; provider?: string; acpBinding?: boolean }>
  nativeForkScope(sid: string): string
  nativeForkUnsupported(sid: string, atSeq: number, scope: string): Promise<boolean | string>
  registerNativeFork(child: string, sid: string, atSeq: number): Promise<void>
}

// Never use a file offset, an assistant chunk or an arbitrary DSH message
// number as an ACP fork point. The adapter must have committed this response
// for this exact session, and an older reply requires its own native cursor.
export function nativeTurns(events: readonly SessionEvent[], sid: string, nativeId: string) {
  type Mark = z.infer<typeof marker>
  const turns: { seq: number; time: number; text: string; proof: Mark }[] = []
  let proof: Mark | undefined
  let head: Mark | undefined
  let text = ''
  let open = false
  for (const e of events) {
    if (e.type === 'turn/start') {
      open = true
      proof = undefined
      text = ''
    }
    if (!open) continue
    if (e.type === 'assistant/message') {
      const { message } = e.data
      const source = message.source as { replayState?: { response?: unknown } } | undefined
      proof = marker.safeParse(source?.replayState?.response).data
      if (proof?.ownerDshSessionId !== sid || proof.agentSessionId !== nativeId) {
        proof = undefined
        continue
      }
      head = proof
      text = visibleText(deliveryText(message.content).replace(/^Warning: Model metadata for [^\n]+\n+/, ''))
        .replace(/\s+/g, ' ')
        .slice(0, 140)
    }
    if (e.type === 'turn/end') {
      if (proof && e.data.reason.kind === 'completed') turns.push({ seq: e.seq, time: e.time, text, proof })
      open = false
    }
  }
  if (!head) return []
  const latest = head
  return turns.flatMap(({ proof, ...turn }) => {
    if (
      proof.profileGeneration !== latest.profileGeneration ||
      proof.bindingEpoch !== latest.bindingEpoch ||
      proof.launchFingerprint !== latest.launchFingerprint ||
      (proof !== latest && !proof.historyForkPoint)
    )
      return []
    return [{ ...turn, latest: proof === latest }]
  })
}
