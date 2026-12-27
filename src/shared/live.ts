import { z } from 'zod'

const sid = z.string().min(1).max(256)
const pin = z.string().uuid()
const target = z.strictObject({
  pin,
  engine: z.enum(['claude', 'codex']),
  name: z.string(),
  folder: z.string(),
  badge: z.string(),
  status: z.enum(['idle', 'busy', 'active', 'waiting']),
})
const delivery = z.strictObject({
  target,
  phase: z.enum(['sending', 'sent', 'queued', 'waiting', 'unknown', 'rejected', 'reply']),
  question: z.string(),
  text: z.string(),
})
export const liveRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('find'), sid, query: z.string().max(200) }),
  z.strictObject({ action: z.literal('send'), sid, pin, text: z.string().min(1).max(5000) }),
  z.strictObject({ action: z.literal('read'), sid }),
  z.strictObject({ action: z.literal('dismiss'), sid, pin }),
])
export const liveResponse = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('choices'), rows: z.array(target) }),
  z.strictObject({ kind: z.literal('deliveries'), rows: z.array(delivery) }),
  z.strictObject({ kind: z.literal('error'), note: z.string() }),
])
export type LiveRequest = z.infer<typeof liveRequest>
export type LiveResponse = z.infer<typeof liveResponse>
export type LiveTarget = z.infer<typeof target>
export type Delivery = z.infer<typeof delivery>
export function pending(d: Delivery) {
  return d.phase === 'sending' || d.phase === 'sent' || d.phase === 'queued' || d.phase === 'waiting'
}
