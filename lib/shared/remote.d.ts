import type { RemoteResult, TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol';
import { type Overview } from './overview.ts';
import { z } from 'zod';
import { type Command, type Result, type Snapshot } from './schema.ts';
export declare const bundleName = "dsh-super-agent-team";
export declare const namespace = "superAgentTeam";
export declare const serviceKey = "superAgentTeamRemote";
export declare const defaultModel: z.ZodObject<{
    provider: z.ZodString;
    model: z.ZodString;
}, z.core.$strict>;
export type DefaultModel = z.infer<typeof defaultModel>;
declare const localAgents: z.ZodArray<z.ZodObject<{
    id: z.ZodString;
    cli: z.ZodString;
    found: z.ZodBoolean;
    path: z.ZodOptional<z.ZodString>;
}, z.core.$strict>>;
export type LocalAgent = z.infer<typeof localAgents>[number];
export interface TeamRemote {
    scanAgents(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<LocalAgent[]>>;
    setDefault(input: DefaultModel, signal?: AbortSignal): Promise<RemoteResult<Result>>;
    hostVersion(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<string>>;
    planNotice(input: {
        sid: string;
    }, signal?: AbortSignal): Promise<RemoteResult<Result | null>>;
    overview(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Overview>>;
    snapshot(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<Snapshot>>;
    command(input: Command, signal?: AbortSignal): Promise<RemoteResult<Result>>;
}
declare module '@deepseek-ai/dsh-typert-protocol' {
    interface TypertRemoteNamespaceMap {
        superAgentTeam: TeamRemote;
    }
    interface TypertRemoteMap {
        'superAgentTeam/setDefault': TeamRemote['setDefault'];
        'superAgentTeam/scanAgents': TeamRemote['scanAgents'];
        'superAgentTeam/hostVersion': TeamRemote['hostVersion'];
        'superAgentTeam/planNotice': TeamRemote['planNotice'];
        'superAgentTeam/overview': TeamRemote['overview'];
        'superAgentTeam/snapshot': TeamRemote['snapshot'];
        'superAgentTeam/command': TeamRemote['command'];
    }
}
export declare const contribution: TypertRemoteContribution;
export {};
