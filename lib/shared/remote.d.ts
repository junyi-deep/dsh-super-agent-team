import type { RemoteResult, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import { type Command, type Result, type Snapshot } from './schema.ts';
export declare const bundleName = "dsh-super-agent-team";
export declare const namespace = "superAgentTeam";
export declare const serviceKey = "superAgentTeamRemote";
export interface TeamRemote {
    snapshot(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Snapshot>>;
    command(input: Command, signal?: AbortSignal): Promise<RemoteResult<Result>>;
}
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface TypertRemoteNamespaceMap {
        superAgentTeam: TeamRemote;
    }
    interface TypertRemoteMap {
        'superAgentTeam/snapshot': TeamRemote['snapshot'];
        'superAgentTeam/command': TeamRemote['command'];
    }
}
export declare const contribution: TypertRemoteContribution;
