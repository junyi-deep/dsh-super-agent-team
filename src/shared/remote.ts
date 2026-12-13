import type {
  InvocationDescriptor,
  RemoteResult,
  TypertRemoteContribution,
} from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { command, result, snapshot, type Command, type Result, type Snapshot } from './schema.ts'
export const bundleName = 'dsh-super-agent-team'
export const namespace = 'superAgentTeam'
export const serviceKey = 'superAgentTeamRemote'
export interface TeamRemote {
  snapshot(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Snapshot>>
  command(input: Command, signal?: AbortSignal): Promise<RemoteResult<Result>>
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespaceMap {
    superAgentTeam: TeamRemote
  }
  interface TypertRemoteMap {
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
  descriptors: [method('snapshot', z.strictObject({}), snapshot), method('command', command, result)],
}
