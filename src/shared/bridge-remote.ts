import { sessionRequest, sessionView, type SessionRequest, type SessionView } from './bridge-session.ts'
import { threadsRequest, threadsResult, type ThreadsRequest, type ThreadsResult } from './threads.ts'
import { liveRequest, liveResponse, type LiveRequest, type LiveResponse } from './live.ts'
import { historyRequest, historyResult, type HistoryRequest, type HistoryResult } from './history.ts'
import type {
  InvocationDescriptor,
  RemoteResult,
  TypertRemoteContribution,
} from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import { result, snapshot, type Result, type Snapshot } from './schema.ts'
export const bundleName = 'dsh-agent-bridge'
export const namespace = 'agentBridge'
export const serviceKey = 'agentBridgeRemote'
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
export interface BridgeRemote {
  session(input: SessionRequest, signal?: AbortSignal): Promise<RemoteResult<SessionView | null>>
  live(input: LiveRequest, signal?: AbortSignal): Promise<RemoteResult<LiveResponse>>
  claudeUsage(input: { sid: string }, signal?: AbortSignal): Promise<RemoteResult<ClaudeUsage | null>>
  threads(input: ThreadsRequest, signal?: AbortSignal): Promise<RemoteResult<ThreadsResult>>
  history(input: HistoryRequest, signal?: AbortSignal): Promise<RemoteResult<HistoryResult>>
  commandPreview(
    input: { sid: string; provider: string },
    signal?: AbortSignal,
  ): Promise<RemoteResult<LocalCommand[] | null>>
  scanAgents(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<LocalAgent[]>>
  setDefault(input: DefaultModel, signal?: AbortSignal): Promise<RemoteResult<Result>>
  hostVersion(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<string>>
  snapshot(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Snapshot>>
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface TypertRemoteNamespaceMap {
    agentBridge: BridgeRemote
  }
  interface TypertRemoteMap {
    'agentBridge/session': BridgeRemote['session']
    'agentBridge/live': BridgeRemote['live']
    'agentBridge/threads': BridgeRemote['threads']
    'agentBridge/history': BridgeRemote['history']
    'agentBridge/commandPreview': BridgeRemote['commandPreview']
    'agentBridge/claudeUsage': BridgeRemote['claudeUsage']
    'agentBridge/setDefault': BridgeRemote['setDefault']
    'agentBridge/scanAgents': BridgeRemote['scanAgents']
    'agentBridge/hostVersion': BridgeRemote['hostVersion']
    'agentBridge/snapshot': BridgeRemote['snapshot']
  }
}
function method(name: keyof BridgeRemote, input: z.ZodType, output: z.ZodType): InvocationDescriptor {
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
    method('session', sessionRequest, sessionView.nullable()),
    method('live', liveRequest, liveResponse),
    method('threads', threadsRequest, threadsResult),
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
    method('snapshot', z.strictObject({}), snapshot),
  ],
}
