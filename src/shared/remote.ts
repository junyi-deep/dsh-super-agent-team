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
export interface TeamRemote {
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
    method('setDefault', defaultModel, result),
    method('scanAgents', z.strictObject({}), localAgents),
    method('hostVersion', z.strictObject({}), z.string()),
    method('planNotice', z.strictObject({ sid: z.string().min(1).max(256) }), result.nullable()),
    method('overview', z.strictObject({}), overview),
    method('snapshot', z.strictObject({}), snapshot),
    method('command', command, result),
  ],
}
