import { botDirectory, type BotDirectory, deskAction, type DeskAction } from './desk.ts'
import { threadsRequest, threadsResult, type ThreadsRequest, type ThreadsResult } from './threads.ts'
import { parallelRequest, parallelResult, type ParallelRequest, type ParallelResult } from './parallel.ts'
import { workflowRequest, workflowResult, type WorkflowRequest, type WorkflowResult } from './workflow.ts'
import { historyRequest, historyResult, type HistoryRequest, type HistoryResult } from './history.ts'
import type {
  InvocationDescriptor,
  RemoteResult,
  TypertRemoteContribution,
} from '@deepseek-ai/dsh-typert-protocol'
import { overview, type Overview } from './overview.ts'
import { z } from 'zod'
import { command, result, snapshot, type Command, type Result, type Snapshot } from './schema.ts'
export const bundleName = 'dsh-super-agent-team'
export const namespace = 'superAgentTeam'
export const serviceKey = 'superAgentTeamRemote'
export const defaultModel = z.strictObject({ provider: z.string().min(1), model: z.string().min(1) })
export type DefaultModel = z.infer<typeof defaultModel>
const localAgents = z.array(
  z.strictObject({ id: z.string(), cli: z.string(), found: z.boolean(), path: z.string().optional() }),
)
export type LocalAgent = z.infer<typeof localAgents>[number]
const commandPreview = z.array(
  z.strictObject({
    name: z.string(),
    description: z.string(),
    kind: z.enum(['command', 'skill']),
  }),
)
export type LocalCommand = z.infer<typeof commandPreview>[number]
const claudeUsage = z.strictObject({
  input: z.number().int().nonnegative(),
  read: z.number().int().nonnegative(),
  write: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
})
export type ClaudeUsage = z.infer<typeof claudeUsage>
export interface TeamRemote {
  bots(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<BotDirectory>>
  desk(input: DeskAction, signal?: AbortSignal): Promise<RemoteResult<Result>>
  claudeUsage(input: { sid: string }, signal?: AbortSignal): Promise<RemoteResult<ClaudeUsage | null>>
  threads(input: ThreadsRequest, signal?: AbortSignal): Promise<RemoteResult<ThreadsResult>>
  parallel(input: ParallelRequest, signal?: AbortSignal): Promise<RemoteResult<ParallelResult>>
  workflow(input: WorkflowRequest, signal?: AbortSignal): Promise<RemoteResult<WorkflowResult>>
  history(input: HistoryRequest, signal?: AbortSignal): Promise<RemoteResult<HistoryResult>>
  commandPreview(
    input: { sid: string; provider: string },
    signal?: AbortSignal,
  ): Promise<RemoteResult<LocalCommand[] | null>>
  scanAgents(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<LocalAgent[]>>
  setDefault(input: DefaultModel, signal?: AbortSignal): Promise<RemoteResult<Result>>
  hostVersion(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<string>>
  planNotice(input: { sid: string }, signal?: AbortSignal): Promise<RemoteResult<Result | null>>
  overview(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Overview>>
  snapshot(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Snapshot>>
  command(input: Command, signal?: AbortSignal): Promise<RemoteResult<Result>>
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespaceMap {
    superAgentTeam: TeamRemote
  }
  interface TypertRemoteMap {
    'superAgentTeam/bots': TeamRemote['bots']
    'superAgentTeam/desk': TeamRemote['desk']
    'superAgentTeam/threads': TeamRemote['threads']
    'superAgentTeam/parallel': TeamRemote['parallel']
    'superAgentTeam/workflow': TeamRemote['workflow']
    'superAgentTeam/history': TeamRemote['history']
    'superAgentTeam/commandPreview': TeamRemote['commandPreview']
    'superAgentTeam/claudeUsage': TeamRemote['claudeUsage']
    'superAgentTeam/setDefault': TeamRemote['setDefault']
    'superAgentTeam/scanAgents': TeamRemote['scanAgents']
    'superAgentTeam/hostVersion': TeamRemote['hostVersion']
    'superAgentTeam/planNotice': TeamRemote['planNotice']
    'superAgentTeam/overview': TeamRemote['overview']
    'superAgentTeam/snapshot': TeamRemote['snapshot']
    'superAgentTeam/command': TeamRemote['command']
  }
}
function method(name: keyof TeamRemote, input: z.ZodType, output: z.ZodType): InvocationDescriptor {
  const id = bundleName + '#' + namespace + '/' + name
  return {
    id,
    service: serviceKey,
    namespace,
    method: name,
    invocation: { kind: 'direct' },
    parameters: [
      {
        name: 'request',
        wire: 'request',
        source: 'json',
        codec: { mode: 'strict', typeSymbol: id + ':input', create: () => input },
      },
    ],
    result: { mode: 'strict', typeSymbol: id + ':output', create: () => output },
    cancellation: { parameter: 'signal' },
  }
}
export const contribution: TypertRemoteContribution = {
  package: bundleName,
  descriptors: [
    method('bots', z.strictObject({}), botDirectory),
    method('desk', deskAction, result),
    method('threads', threadsRequest, threadsResult),
    method('parallel', parallelRequest, parallelResult),
    method('workflow', workflowRequest, workflowResult),
    method('history', historyRequest, historyResult),
    method('claudeUsage', z.strictObject({ sid: z.string().min(1).max(256) }), claudeUsage.nullable()),
    method(
      'commandPreview',
      z.strictObject({
        sid: z.string().min(1).max(256),
        provider: z.string().regex(/^acp-[a-z0-9_.-]{1,80}$/i),
      }),
      commandPreview.nullable(),
    ),
    method('setDefault', defaultModel, result),
    method('scanAgents', z.strictObject({}), localAgents),
    method('hostVersion', z.strictObject({}), z.string()),
    method('planNotice', z.strictObject({ sid: z.string().min(1).max(256) }), result.nullable()),
    method('overview', z.strictObject({}), overview),
    method('snapshot', z.strictObject({}), snapshot),
    method('command', command, result),
  ],
}
