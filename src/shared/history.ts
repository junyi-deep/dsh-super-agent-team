import { z } from 'zod'

export const historyEngines = ['claude', 'codex', 'opencode', 'pi'] as const
const agent = z.enum(historyEngines)
const id = z.string().min(1).max(256)
const token = z.string().regex(/^[a-f\d]{64}$/)
const key = { id: token, workspace: id }
export const historyRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('list'),
    agent: agent.optional(),
    query: z.string().max(160).optional(),
    workspace: id.optional(),
    since: z.int().nonnegative().optional(),
    before: z.int().positive().optional(),
    offset: z.int().nonnegative().optional(),
    refresh: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal('preview'), ...key }),
  z.strictObject({ action: z.literal('import'), ...key, revision: token, model: id }),
  z.strictObject({ action: z.literal('resume'), ...key, revision: token, model: id }),
])

const row = z.strictObject({
  ...key,
  agent,
  title: z.string(),
  updated: z.number(),
  excerpt: z.string(),
  sid: id.optional(),
  archived: z.boolean().optional(),
})

export const historySnapshot = z.strictObject({
  ...key,
  agent,
  nativeId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  messages: z
    .array(
      z.strictObject({
        role: z.enum(['user', 'assistant']),
        text: z.string().min(1).max(12000),
      }),
    )
    .min(1)
    .max(40),
  truncated: z.boolean(),
})
export const historyResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('list'),
    rows: z.array(row),
    total: z.int(),
    workspaces: z.array(z.strictObject({ id, label: z.string() })),
    warning: z.string(),
  }),
  z.strictObject({
    kind: z.literal('preview'),
    row,
    snapshot: historySnapshot,
    revision: token,
    models: z.array(z.string()),
    native: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('opened'), sid: id }),
  z.strictObject({ kind: z.literal('error'), note: z.string() }),
])

export type HistoryRequest = z.infer<typeof historyRequest>
export type HistoryResult = z.infer<typeof historyResult>
export type HistorySnapshot = z.infer<typeof historySnapshot>
export type HistoryRow = z.infer<typeof row>
export const historyPage = 16
