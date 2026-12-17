import { type BotDirectory, type DeskAction } from './desk.ts';
import { type ThreadsRequest, type ThreadsResult } from './threads.ts';
import { type ParallelRequest, type ParallelResult } from './parallel.ts';
import { type WorkflowRequest, type WorkflowResult } from './workflow.ts';
import { type HistoryRequest, type HistoryResult } from './history.ts';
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
declare const commandPreview: z.ZodArray<z.ZodObject<{
    name: z.ZodString;
    description: z.ZodString;
    kind: z.ZodEnum<{
        command: "command";
        skill: "skill";
    }>;
}, z.core.$strict>>;
export type LocalCommand = z.infer<typeof commandPreview>[number];
declare const claudeUsage: z.ZodObject<{
    input: z.ZodNumber;
    read: z.ZodNumber;
    write: z.ZodNumber;
    output: z.ZodNumber;
}, z.core.$strict>;
export type ClaudeUsage = z.infer<typeof claudeUsage>;
export interface TeamRemote {
    bots(input: Record<string, never>, signal?: AbortSignal): Promise<RemoteResult<BotDirectory>>;
    desk(input: DeskAction, signal?: AbortSignal): Promise<RemoteResult<Result>>;
    claudeUsage(input: {
        sid: string;
    }, signal?: AbortSignal): Promise<RemoteResult<ClaudeUsage | null>>;
    threads(input: ThreadsRequest, signal?: AbortSignal): Promise<RemoteResult<ThreadsResult>>;
    parallel(input: ParallelRequest, signal?: AbortSignal): Promise<RemoteResult<ParallelResult>>;
    workflow(input: WorkflowRequest, signal?: AbortSignal): Promise<RemoteResult<WorkflowResult>>;
    history(input: HistoryRequest, signal?: AbortSignal): Promise<RemoteResult<HistoryResult>>;
    commandPreview(input: {
        sid: string;
        provider: string;
    }, signal?: AbortSignal): Promise<RemoteResult<LocalCommand[] | null>>;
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
        'superAgentTeam/bots': TeamRemote['bots'];
        'superAgentTeam/desk': TeamRemote['desk'];
        'superAgentTeam/threads': TeamRemote['threads'];
        'superAgentTeam/parallel': TeamRemote['parallel'];
        'superAgentTeam/workflow': TeamRemote['workflow'];
        'superAgentTeam/history': TeamRemote['history'];
        'superAgentTeam/commandPreview': TeamRemote['commandPreview'];
        'superAgentTeam/claudeUsage': TeamRemote['claudeUsage'];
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
