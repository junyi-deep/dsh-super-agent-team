import { z } from 'zod'

const id = z.string().min(1).max(256)
const target = z.strictObject({ provider: id, model: id })
const candidate = z.strictObject({
  id: z.uuid(),
  ...target.shape,
  path: z.string(),
  workspace: z.string(),
  sid: z.string(),
  status: z.enum(['preparing', 'running', 'completed', 'cancelled', 'failed', 'unknown', 'removed']),
  note: z.string(),
  tokens: z.int(),
})
const repo = z.strictObject({
  workspace: id,
  path: z.string(),
  folder: z.string(),
  base: z.string().regex(/^[a-f0-9]{40,64}$/),
  checkpoint: z.strictObject({ id: z.uuid(), files: z.array(z.string()), candidate: z.uuid() }).optional(),
})
export const parallelRun = z.strictObject({
  id: z.uuid(),
  created: z.number(),
  prompt: z.string(),
  repos: z.array(repo),
  candidates: z.array(candidate),
})
const address = { run: z.uuid(), candidate: z.uuid() }
const item = { workspace: id, ...address }
const selectedFiles = z.array(z.string().min(1).max(1024)).min(1).max(80)
const version = z.string().regex(/^[a-f0-9]{64}$/)
export const parallelRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({
    action: z.literal('start'),
    prompt: z.string().trim().min(1).max(12000),
    workspaces: z.array(id).min(1).max(4),
    targets: z.array(target).min(2).max(4),
  }),
  z.strictObject({ action: z.literal('stop'), ...address }),
  z.strictObject({ action: z.literal('review'), ...item }),
  z.strictObject({ action: z.literal('adopt'), ...item, version, files: selectedFiles }),
  z.strictObject({
    action: z.literal('undo'),
    run: z.uuid(),
    workspace: id,
    checkpoint: z.uuid(),
    files: selectedFiles.optional(),
  }),
  z.strictObject({ action: z.literal('summary'), run: z.uuid() }),
  z.strictObject({ action: z.literal('prepareRemoval'), ...address }),
  z.strictObject({ action: z.literal('remove'), ...address, version }),
  z.strictObject({ action: z.literal('forget'), run: z.uuid() }),
])
export const parallelResult = z.strictObject({
  ok: z.boolean(),
  note: z.string(),
  workspaces: z.array(z.strictObject({ id, title: z.string(), path: z.string() })),
  runs: z.array(parallelRun),
  summary: z
    .array(
      z.strictObject({
        candidate: z.uuid(),
        workspace: id,
        count: z.int(),
        blocked: z.int(),
        note: z.string(),
      }),
    )
    .optional(),
  review: z
    .strictObject({
      ...item,
      version,
      changes: z.array(z.strictObject({ file: z.string(), patch: z.string(), blocked: z.string() })),
    })
    .optional(),
  removal: z.strictObject({ ...address, version, files: z.array(z.string()) }).optional(),
})
export type ParallelRequest = z.infer<typeof parallelRequest>
export type ParallelResult = z.infer<typeof parallelResult>
export type ParallelRun = z.infer<typeof parallelRun>
export type Candidate = ParallelRun['candidates'][number]
export type Repository = ParallelRun['repos'][number]
