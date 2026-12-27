import { z } from 'zod'
import { session } from './schema.ts'

const id = z.string().min(1).max(512)
const sid = { sid: id }
export const threadsRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('find'), ...sid, query: z.string().max(240) }),
  z.strictObject({ action: z.literal('timeline'), ...sid }),
  z.strictObject({ action: z.literal('native'), ...sid }),
  z.strictObject({ action: z.literal('fork'), ...sid, through: z.int().positive() }),
  z.strictObject({
    action: z.literal('preview'),
    ...sid,
    target: id,
    before: z.int().positive().optional(),
    combined: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal('reference'), ...sid, target: id }),
  z.strictObject({
    action: z.literal('branch'),
    ...sid,
    provider: id,
    model: id,
    through: z.int().positive().optional(),
  }),
  z.strictObject({ action: z.literal('delegate'), ...sid, provider: id, model: id }),
])
export const line = z.object({
  seq: z.int(),
  origin: id.optional(),
  localSeq: z.int().optional(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  time: z.number(),
})
export const link = z.object({
  from: id,
  through: z.int(),
  anchor: id,
  workspace: id,
  created: z.number(),
  provider: id,
  model: id,
  native: z.literal(true).optional(),
})
export const threadRow = session.extend({ workspace: z.string(), link: link.optional() })
export const threadsResult = z.object({
  ok: z.boolean(),
  note: z.string().optional(),
  sid: id.optional(),
  token: z.string().optional(),
  rows: z.array(threadRow).optional(),
  lines: z.array(line).optional(),
  earlier: z.boolean().optional(),
  turns: z
    .array(
      z.strictObject({ seq: z.int().positive(), text: z.string(), time: z.number(), latest: z.boolean() }),
    )
    .optional(),
})
export type Link = z.infer<typeof link>
export type ThreadRow = z.infer<typeof threadRow>
export type Line = z.infer<typeof line>
export type ThreadsRequest = z.infer<typeof threadsRequest>
export type ThreadsResult = z.infer<typeof threadsResult>

// Canonical DSH wire grammar. Keep the id lossless but remove markup from the display label.
export function mention(id: string, title: string) {
  const payload = btoa(
    Array.from(new TextEncoder().encode(JSON.stringify(id)), (b) => String.fromCharCode(b)).join(''),
  )
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  const label =
    title
      .replace(/[\[\]\\\r\n]/gu, ' ')
      .replace(/dsh-session:/gi, '')
      .trim()
      .slice(0, 100) || '会话'
  return '@[' + label + '](dsh-session:' + payload + ')'
}
