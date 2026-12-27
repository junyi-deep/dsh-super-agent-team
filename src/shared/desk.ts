import type { Row } from './schema.ts'
import { z } from 'zod'
import { projectAction } from './projects.ts'

// A synthetic blank label isn't a saved title. Keep the team name as a
// fallback, without changing its goal, address or external bindings.
export function botTitle(team: { wid: string; name: string }, leader: Row | undefined) {
  if (!leader || leader.wid !== team.wid || leader.child || leader.archived) return team.name
  if (leader.title === '会话 ' + leader.id.slice(-8) || (leader.blank && leader.title === '新会话'))
    return team.name
  return leader.title || team.name
}

export const botProfile = z.object({
  handle: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_-]{1,31}$/),
  bio: z.string().trim().max(240),
  avatar: z.string().trim().max(24),
  accepting: z.boolean(),
})
export type BotProfile = z.infer<typeof botProfile>
const id = z.string().min(1).max(256)
export const botDirectory = z.array(
  z.object({
    id,
    leader: id,
    handle: id,
    name: id,
    avatar: botProfile.shape.avatar.optional(),
    bio: z.string(),
    reason: z.string(),
    provider: z.string(),
  }),
)
export type BotDirectory = z.infer<typeof botDirectory>
const text = z.string().trim().min(1).max(5000)
const change = z.object({ tid: id, revision: z.int() })
const submission = change.extend({
  key: id.optional(),
  source: z.strictObject({ sid: id, wid: id }).optional(),
})
export const deskAction = z.union([
  z.strictObject({
    action: z.literal('botMessage'),
    sid: id,
    key: id,
    handle: id,
    tid: id,
    leader: id,
    text,
  }),
  change.extend({ action: z.literal('resolveCancel'), mid: id, cancel: z.boolean() }),
  change.extend({ action: z.literal('bot'), bot: botProfile }),
  submission.extend({ action: z.literal('create'), text, draft: z.boolean().optional() }),
  submission.extend({ action: z.literal('append'), mid: id, text }),
  change.extend({
    action: z.literal('comment'),
    key: id,
    mid: id,
    task: id,
    deliveryVersion: z.int().positive(),
    text,
  }),
  change.extend({ action: z.enum(['start', 'dismiss']), mid: id }),
  z.object({ action: z.literal('project'), value: projectAction, revision: z.int() }),
])
export type DeskAction = z.infer<typeof deskAction>
export const desk = z.object({
  revision: z.int(),
  ownerKey: id.optional(),
  bots: z.array(
    botProfile.extend({
      tid: id,
      activity: z.string(),
      available: z.boolean(),
      reason: z.string(),
    }),
  ),
  cards: z.array(
    z.object({
      tid: id,
      mid: id,
      code: z.string(),
      title: z.string(),
      project: z.string(),
      source: z.string(),
      at: z.number(),
      created: z.number(),
      done: z.int(),
      total: z.int(),
      status: z.string(),
      group: z.enum(['todo', 'running', 'attention', 'done', 'archived']),
      reason: z.string(),
      activity: z.string(),
      pending: z.boolean(),
      startedAt: z.number().optional(),
      deliveryVersion: z.int().positive().optional(),
      tokens: z.number(),
    }),
  ),
  issues: z.array(
    z.object({
      tid: id,
      mid: z.string(),
      task: z.string(),
      taskTitle: z.string().optional(),
      sid: z.string(),
      reason: z.string(),
      at: z.number(),
    }),
  ),
})
export type Desk = z.infer<typeof desk>
export type Card = Desk['cards'][number]
