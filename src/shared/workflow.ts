import { z } from 'zod'

const id = z.string().trim().min(1).max(256)
const text = z.string().trim().min(1).max(12000)
const title = z.string().trim().min(1).max(160)
const time = z.int().nonnegative().max(8640000000000000)
const revision = z.int().nonnegative()
const trigger = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('timer'), at: time, interval: z.int().min(0).max(525600) }),
  z.strictObject({ kind: z.literal('task'), task: id, phase: z.enum(['done', 'failed']) }),
  z.strictObject({ kind: z.literal('message'), match: title }),
  z.strictObject({ kind: z.literal('manual') }),
])
const step = z.strictObject({ sid: id, text, review: z.enum(['self', 'human']) })
const definition = z.strictObject({
  name: title,
  team: id,
  trigger,
  steps: z.array(step).min(1).max(8),
  approvalMinutes: z.int().min(0).max(43200),
})
const flow = definition.extend({
  id,
  steps: z
    .array(step.extend({ wid: id, provider: z.string() }))
    .min(1)
    .max(8),
  approvalVersion: revision.optional(),
  cursor: id.optional(),
  sequence: z.int().positive().optional(),
  paused: z.boolean(),
  // The run and its tasks are committed in the same transaction. Only the
  // latest run blocks a new one; the full task ledger remains on the board.
  history: z.array(z.strictObject({ mission: id, at: time })).max(20),
  phase: z.enum(['armed', 'active', 'done', 'blocked']),
  note: z.string(),
  expired: z.boolean(),
})
export const workflows = z.strictObject({
  groups: z.array(z.strictObject({ sid: id, name: title })),
  holds: z.array(z.strictObject({ sid: id, reason: z.enum(['quota', 'snooze']), until: time })),
  flows: z.array(flow).max(128),
})
export const emptyWorkflows = (): WorkflowState => ({ groups: [], holds: [], flows: [] })
export const workflowRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('group'), revision, sid: id, name: z.string().trim().max(160) }),
  z.strictObject({ action: z.literal('snooze'), revision, sid: id, until: time }),
  z.strictObject({ action: z.literal('wake'), revision, sid: id }),
  z.strictObject({ action: z.literal('create'), revision, definition }),
  z.strictObject({
    action: z.literal('control'),
    revision,
    id,
    op: z.enum(['pause', 'resume', 'delete', 'fire']),
  }),
  z.strictObject({ action: z.literal('signal'), id, sequence: z.int().positive() }),
  z.strictObject({ action: z.literal('queue'), sid: id }),
  z.strictObject({
    action: z.literal('edit'),
    sid: id,
    item: id,
    version: id,
    text: z
      .string()
      .max(12000)
      .refine((value) => !!value.trim()),
  }),
  z.strictObject({ action: z.literal('steer'), sid: id, item: id, version: id }),
  z.strictObject({ action: z.literal('remove'), sid: id, item: id, version: id }),
])
export const workflowResult = z.strictObject({
  ok: z.boolean(),
  note: z.string(),
  id: id.optional(),
  queue: z
    .array(
      z.strictObject({
        id,
        version: id,
        text: z.string(),
        editable: z.boolean(),
        steerable: z.boolean(),
        steering: z.boolean(),
      }),
    )
    .optional(),
})
export type WorkflowState = z.infer<typeof workflows>
export type Workflow = z.infer<typeof flow>
export type WorkflowDefinition = z.infer<typeof definition>
export type WorkflowRequest = z.infer<typeof workflowRequest>
export type WorkflowResult = z.infer<typeof workflowResult>
export type QueuedItem = NonNullable<WorkflowResult['queue']>[number]
