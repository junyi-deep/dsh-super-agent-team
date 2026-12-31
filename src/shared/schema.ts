import { botProfile } from './desk.ts'
import { projectsSchema } from './projects.ts'
import { intakeSchema } from './intake.ts'
import { z } from 'zod'
import { workflows } from './workflow.ts'

export const engines = ['dsh', 'claude', 'codex', 'opencode', 'pi'] as const
export const names = {
  dsh: 'DSH',
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  pi: 'Pi',
  external: '外部内核',
}
const engineKinds = z.enum([...engines, 'external'])
export type Engine = z.infer<typeof engineKinds>
export const modes = ['manual', 'plan', 'auto'] as const
export const levels = ['read', 'chat', 'work', 'manage'] as const
export const reviews = ['self', 'human', 'agent', 'check'] as const
export const phases = [
  'blocked',
  'ready',
  'running',
  'waiting',
  'review',
  'done',
  'failed',
  'cancelled',
  'unknown',
] as const
const id = z.string().trim().min(1).max(256)
const text = z.string().trim().min(1).max(12000)
const ids = z.array(id).max(128)
const title = z.string().trim().min(1).max(160)
export const seat = z.object({ role: title, engine: engineKinds })
export const vacancyGroup = seat.extend({ tasks: z.array(id), roster: z.number().optional() })
export type VacancyGroup = z.infer<typeof vacancyGroup>
const limits = z.object({
  parallel: z.int().min(1).max(32),
  depth: z.int().min(1).max(16),
  retries: z.int().min(0).max(5),
  hops: z.int().min(1).max(100),
  minutes: z.int().min(1).max(1440),
  tokens: z.int().min(0).max(100000000),
  members: z.int().min(1).max(100),
})
export type Limits = z.infer<typeof limits>
export const defaults: Limits = {
  parallel: 4,
  depth: 3,
  retries: 1,
  hops: 8,
  minutes: 60,
  tokens: 0,
  members: 12,
}
const role = z.object({
  role: title,
  instructions: z.string().max(5000),
  level: z.enum(levels),
  provider: z.string(),
  model: z.string(),
})
const member = role.extend({ sid: id, wid: id, depth: z.int(), engine: engineKinds.optional() })
const attempt = z.object({
  deliveryVersion: z.int().positive().optional(),
  run: z.string(),
  sid: z.string(),
  number: z.int(),
  started: z.number(),
  ended: z.number(),
  tokens: z.number(),
  phase: z.enum(phases),
  result: z.string(),
  proof: z.string(),
  note: z.string(),
})
const task = z.object({
  // Only a matching native receipt can turn this provisional report into a failure.
  failureReport: id.optional(),
  failureHint: z.string().optional(),
  recoveryGrant: z.string().optional(),
  recovery: z
    .object({
      state: z.enum(['assessing', 'fixing', 'escalated', 'resolved']),
      owner: id,
      label: title,
      job: id,
      at: z.number(),
      until: z.number(),
      reason: z.string(),
      feedback: z.string(),
      handoff: z.string().optional(),
    })
    .optional(),
  deliveryVersion: z.int().positive().optional(),
  routed: id.optional(),
  mission: id.optional(),
  unit: title.optional(),
  history: z.array(attempt).optional(),
  id,
  title,
  sid: z.union([id, z.literal('')]),
  vacancy: seat.optional(),
  description: z.string(),
  deps: ids,
  priority: z.int(),
  files: z.array(z.string()),
  review: z.enum(reviews),
  reviewer: z.string(),
  phase: z.enum(phases),
  result: z.string(),
  note: z.string(),
  created: z.number(),
  started: z.number(),
  attempt: z.int(),
  hop: z.int().optional(),
  approved: z.boolean(),
  proof: z.string(),
  expect: z.string(),
  run: z.string(),
})
const team = z.object({
  bot: botProfile.optional(),
  missions: z
    .array(
      z.object({
        id,
        title,
        request: z.string(),
        created: z.number(),
        isolated: z.array(z.object({ sid: id, member: id })).optional(),
        code: id.optional(),
        project: id.optional(),
        acceptedAt: z.number().optional(),
        planningTokens: z.number().nonnegative().optional(),
        planningCount: z.int().nonnegative().optional(),
        waitingAt: z.number().optional(),
        waitedMs: z.number().optional(),
        planning: id.optional(),
        pending: z.string().optional(),
        followup: z
          .object({
            text: z.string().min(1).max(12000),
            leader: id,
            approval: z.int().nonnegative().optional(),
          })
          .optional(),
        deliveryVersion: z.int().positive().optional(),
        acceptedVersion: z.int().positive().optional(),
        cancelRequested: z.boolean().optional(),
        external: id.optional(),
        draft: z.boolean().optional(),
        dismissed: z.boolean().optional(),
        events: z
          .array(
            z.object({
              at: z.number(),
              text: z.string(),
              kind: z.string(),
              task: id.optional(),
              version: z.int().positive().optional(),
            }),
          )
          .optional(),
        source: z.object({ sid: id, key: id, wid: id.optional() }).optional(),
        hold: z.boolean().optional(),
        holdReason: z.literal('approval-timeout').optional(),
        accepted: z.boolean().optional(),
        archived: z.boolean().optional(),
      }),
    )
    .optional(),
  memberProvider: id.optional(),
  memberProviderEngine: engineKinds.optional(),
  openRoles: z.array(seat).optional(),
  chatAt: z.number().optional(),
  id,
  wid: id,
  name: title,
  goal: z.string(),
  mode: z.enum(modes),
  autoApprovePlans: z.boolean().optional(),
  planApprovalVersion: z.int().nonnegative().optional(),
  leader: z.string(),
  members: z.array(member),
  tasks: z.array(task),
  paused: z.boolean(),
  limits,
  used: z.number(),
  messages: z.array(
    z.object({
      id,
      at: z.number(),
      from: id,
      to: z.string(),
      text: z.string(),
      nativeSeat: id.optional(),
      task: z.string(),
      hop: z.int(),
    }),
  ),
  waits: z.array(z.object({ sid: id, ids, hop: z.int().optional(), any: z.boolean(), until: z.number() })),
})
const job = z.object({
  recovery: z.literal(true).optional(),
  // A direct owner message is bound to a real source and the selected Bot.
  // The destination is always job.sid, never a planner or an isolated copy.
  botMessage: z.object({ sourceWorkspace: id, handle: id }).optional(),
  routed: id.optional(),
  mid: id.optional(),
  refs: ids.optional(),
  plan: z.boolean().optional(),
  planApprovalVersion: z.int().nonnegative().optional(),
  // Only direct peer requests have a return route. Legacy notifications stay one-way.
  replyMode: z.enum(['request', 'answered', 'receipt', 'notice']).optional(),
  inReplyTo: id.optional(),
  id,
  tid: id,
  sid: id,
  from: id,
  task: z.string(),
  body: z.string(),
  hop: z.int(),
  at: z.number(),
  phase: z.enum(['queued', 'sent', 'received', 'unknown', 'cancelled']),
  run: z.string(),
})
export const state = z.object({
  ownerKey: id.optional(),
  deskReceipts: z
    .array(z.object({ key: id, fingerprint: id, tid: id, mid: id, note: z.string() }))
    .optional(),
  intake: intakeSchema.optional(),
  projects: projectsSchema.optional(),
  counters: z.record(z.string(), z.int().nonnegative()).optional(),
  botReceipts: z
    .array(z.object({ sid: id, key: id, tid: id, note: z.string(), fingerprint: z.string().optional() }))
    .optional(),
  workflows: workflows.optional(),
  revision: z.int(),
  teams: z.array(team),
  limits,
  jobs: z.array(job),
  templates: z.array(
    z.object({
      id,
      name: title,
      roles: z.array(role),
      leader: z.int(),
      recipe: z.object({ code: id, outcome: z.string().max(240) }).optional(),
    }),
  ),
  paused: z.array(id),
})
export type State = z.infer<typeof state>
export function sessionPaused(s: State, sid: string) {
  return s.paused.includes(sid) || !!s.workflows?.holds.some((h) => h.sid === sid)
}
export type Team = State['teams'][number]
export function autoApproves(team: Team): boolean {
  return team.mode !== 'manual' && (team.autoApprovePlans ?? team.mode === 'auto')
}
export type Member = Team['members'][number]
export type Task = Team['tasks'][number]
export type Job = State['jobs'][number]
export const fresh = (): State => ({
  revision: 0,
  teams: [],
  jobs: [],
  limits: { ...defaults, parallel: 8, members: 40 },
  templates: [],
  paused: [],
})
export const session = z.object({
  id,
  wid: z.string(),
  title: z.string(),
  provider: z.string(),
  model: z.string(),
  running: z.boolean(),
  blank: z.boolean().optional(),
  engine: engineKinds.optional(),
  unavailable: z.string().optional(),
  archived: z.boolean(),
  pending: z.number(),
  child: z.boolean(),
})
export type Row = z.infer<typeof session>
export const workspace = z.object({ id, title: z.string(), path: z.string() })
export type Workspace = z.infer<typeof workspace>
export const catalog = z.object({
  sessions: z.array(session),
  workspaces: z.array(workspace),
  providers: z.array(
    z.object({ id, name: z.string(), engine: engineKinds.optional(), unavailable: z.string().optional() }),
  ),
})
export type Catalog = z.infer<typeof catalog>
export const actions = [
  'acceptMission',
  'archiveMission',
  'deleteMission',
  'confirmScope',
  'group',
  'rework',
  'sessionTitle',
  'propose',
  'children',
  'plan',
  'team',
  'rename',
  'disband',
  'leader',
  'member',
  'remove',
  'mode',
  'autoApprovePlans',
  'memberProvider',
  'fillSeats',
  'limits',
  'pause',
  'stop',
  'queue',
  'template',
  'forget',
  'task',
  'assign',
  'approve',
  'reject',
  'retry',
  'interrupt',
  'priority',
  'report',
  'message',
  'wait',
  'spawn',
  'handoff',
  'list',
  'models',
  'preview',
] as const
export const command = z.strictObject({
  action: z.enum(actions),
  seats: z.array(vacancyGroup).min(1).max(100).optional(),
  deliveryVersion: z.int().nonnegative().optional(),
  mission: id.optional(),
  unit: title.optional(),
  revision: z.int().optional(),
  team: id.optional(),
  workspace: id.optional(),
  sid: id.optional(),
  task: id.optional(),
  title: title.optional(),
  text: text.optional(),
  role: title.optional(),
  instructions: z.string().max(5000).optional(),
  level: z.enum(levels).optional(),
  mode: z.enum(modes).optional(),
  priority: z.int().min(-999).max(999).optional(),
  files: z.array(id).max(80).optional(),
  deps: ids.optional(),
  review: z.enum(reviews).optional(),
  reviewer: id.optional(),
  provider: id.optional(),
  model: id.optional(),
  limits: limits.optional(),
  template: id.optional(),
  flag: z.boolean().optional(),
  minutes: z.int().min(1).max(1440).optional(),
  proof: z.string().max(4000).optional(),
})
export type Command = z.infer<typeof command>
const child = z.object({
  id,
  parent: id,
  depth: z.int(),
  mode: z.string(),
  label: z.string(),
  activity: z.string(),
})
export type Child = z.infer<typeof child>
export const result = z.object({
  vacancies: z.array(vacancyGroup).optional(),
  leader: id.optional(),
  ok: z.boolean(),
  note: z.string(),
  retryDraft: z.string().max(6500).optional(),
  id: z.string().optional(),
  models: z.array(z.string()).optional(),
  children: z.array(child).optional(),
})
export type Result = z.infer<typeof result>
export const snapshot = catalog.extend({
  data: state,
  pluginVersion: z.string().optional(),
  planningSessions: z.array(id).optional(),
})
export type Snapshot = z.infer<typeof snapshot>
export function engine(provider: string): Engine {
  if (provider.startsWith('acp-'))
    return engines.find((k) => k !== 'dsh' && k === provider.slice(4)) ?? 'external'
  return engines.find((k) => k === provider) ?? 'dsh'
}
