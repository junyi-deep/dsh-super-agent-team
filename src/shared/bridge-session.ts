import { z } from 'zod'
import { bridgeChild } from './bridge-children.ts'

const scope = { sid: z.string().min(1).max(256), provider: z.string().regex(/^acp-[a-z0-9_.-]{1,80}$/i) }
export const sessionRequest = z.discriminatedUnion('action', [
  z.strictObject({ ...scope, action: z.literal('read') }),
  z.strictObject({ ...scope, action: z.literal('cancel'), child: z.string().min(1).max(256) }),
])
const names = z.array(z.string())
export const sessionResources = z.strictObject({
  skills: names.optional(),
  hooks: names.optional(),
  observed: names.optional(),
  agents: names.optional(),
  mcp: z.array(z.strictObject({ name: z.string(), status: z.string() })).optional(),
})
export const sessionView = z.strictObject({
  children: z.array(bridgeChild),
  resources: sessionResources,
  runtime: z
    .strictObject({
      turn: z.enum(['idle', 'running', 'stopping', 'cancelled', 'finished', 'unknown']),
      followup: z.enum(['none', 'injecting', 'injected', 'promptRequired', 'unknown']),
      steering: z.boolean(),
      compact: z.boolean(),
      usage: z.strictObject({ used: z.number(), size: z.number() }).optional(),
      compaction: z.enum(['running', 'completed', 'failed']).optional(),
    })
    .nullable(),
  sent: z.boolean().optional(),
})
export type SessionResources = z.infer<typeof sessionResources>
export type SessionView = z.infer<typeof sessionView>
export type SessionRequest = z.infer<typeof sessionRequest>
