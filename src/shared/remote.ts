import { botDirectory, type BotDirectory, deskAction, type DeskAction } from './desk.ts'
import { parallelRequest, parallelResult, type ParallelRequest, type ParallelResult } from './parallel.ts'
import { workflowRequest, workflowResult, type WorkflowRequest, type WorkflowResult } from './workflow.ts'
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
export type { LocalAgent, LocalCommand, ClaudeUsage, DefaultModel } from './bridge-remote.ts'
export interface TeamRemote {
  bots(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<BotDirectory>>
  desk(input: DeskAction, signal?: AbortSignal): Promise<RemoteResult<Result>>
  parallel(input: ParallelRequest, signal?: AbortSignal): Promise<RemoteResult<ParallelResult>>
  workflow(input: WorkflowRequest, signal?: AbortSignal): Promise<RemoteResult<WorkflowResult>>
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
    'superAgentTeam/parallel': TeamRemote['parallel']
    'superAgentTeam/workflow': TeamRemote['workflow']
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
    method('parallel', parallelRequest, parallelResult),
    method('workflow', workflowRequest, workflowResult),
    method('hostVersion', z.strictObject({}), z.string()),
    method('planNotice', z.strictObject({ sid: z.string().min(1).max(256) }), result.nullable()),
    method('overview', z.strictObject({}), overview),
    method('snapshot', z.strictObject({}), snapshot),
    method('command', command, result),
  ],
}
