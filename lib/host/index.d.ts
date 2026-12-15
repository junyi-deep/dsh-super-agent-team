declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'super-team-members': {
            kind: 'super-team-members';
            form: 'notice';
            summary: string;
        };
        'super-team-plan': {
            kind: 'super-team-plan';
            form: 'notice';
            summary: string;
        };
    }
}
import type { Context } from '@deepseek-ai/cordis';
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { type DefaultModel } from '../shared/remote.ts';
import { type Command, type Result } from '../shared/schema.ts';
import { Engine } from './engine.ts';
export declare const name = "super-agent-team";
export declare const inject: string[];
declare class TeamService extends TypertRemoteService {
    private engine;
    private notices;
    constructor(ctx: Context, engine: Engine, notices: Map<string, Promise<Result>>);
    private owner;
    scanAgents(): Promise<never[] | {
        id: string;
        cli: string;
        found: boolean;
        path: string | undefined;
    }[]>;
    hostVersion(): Promise<string>;
    setDefault(request: DefaultModel): Promise<Result>;
    planNotice({ sid }: {
        sid: string;
    }): Promise<Result | null>;
    overview(): Promise<{
        sessions: {
            id: string;
            wid: string;
            title: string;
            provider: string;
            model: string;
            running: boolean;
            blank?: boolean | undefined;
            archived: boolean;
            pending: number;
            child: boolean;
        }[];
        workspaces: {
            id: string;
            title: string;
            path: string;
        }[];
        teams: {
            id: string;
            name: string;
            wid: string;
            leader: string;
            members: string[];
            at: number;
            paused: boolean;
            done: number;
            total: number;
            running: number;
            attention: number;
            reason: string;
        }[];
    }>;
    snapshot(): Promise<{
        sessions: {
            id: string;
            wid: string;
            title: string;
            provider: string;
            model: string;
            running: boolean;
            blank?: boolean | undefined;
            archived: boolean;
            pending: number;
            child: boolean;
        }[];
        workspaces: {
            id: string;
            title: string;
            path: string;
        }[];
        providers: {
            id: string;
            name: string;
        }[];
        data: {
            revision: number;
            teams: {
                missions?: {
                    id: string;
                    title: string;
                    request: string;
                    created: number;
                    hold?: boolean | undefined;
                    accepted?: boolean | undefined;
                    archived?: boolean | undefined;
                }[] | undefined;
                memberProvider?: string | undefined;
                chatAt?: number | undefined;
                id: string;
                wid: string;
                name: string;
                goal: string;
                mode: "auto" | "manual" | "plan";
                autoApprovePlans?: boolean | undefined;
                planApprovalVersion?: number | undefined;
                leader: string;
                members: {
                    role: string;
                    instructions: string;
                    level: "chat" | "manage" | "read" | "work";
                    provider: string;
                    model: string;
                    sid: string;
                    wid: string;
                    depth: number;
                }[];
                tasks: {
                    mission?: string | undefined;
                    unit?: string | undefined;
                    history?: {
                        run: string;
                        sid: string;
                        number: number;
                        started: number;
                        ended: number;
                        tokens: number;
                        phase: "blocked" | "cancelled" | "done" | "failed" | "ready" | "review" | "running" | "unknown" | "waiting";
                        result: string;
                        proof: string;
                        note: string;
                    }[] | undefined;
                    id: string;
                    title: string;
                    sid: string;
                    vacancy?: {
                        role: string;
                        engine: "claude" | "codex" | "dsh" | "opencode" | "pi";
                    } | undefined;
                    description: string;
                    deps: string[];
                    priority: number;
                    files: string[];
                    review: "agent" | "check" | "human" | "self";
                    reviewer: string;
                    phase: "blocked" | "cancelled" | "done" | "failed" | "ready" | "review" | "running" | "unknown" | "waiting";
                    result: string;
                    note: string;
                    created: number;
                    started: number;
                    attempt: number;
                    hop?: number | undefined;
                    approved: boolean;
                    proof: string;
                    expect: string;
                    run: string;
                }[];
                paused: boolean;
                limits: {
                    parallel: number;
                    depth: number;
                    retries: number;
                    hops: number;
                    minutes: number;
                    tokens: number;
                    members: number;
                };
                used: number;
                messages: {
                    id: string;
                    at: number;
                    from: string;
                    to: string;
                    text: string;
                    task: string;
                    hop: number;
                }[];
                waits: {
                    sid: string;
                    ids: string[];
                    hop?: number | undefined;
                    any: boolean;
                    until: number;
                }[];
            }[];
            limits: {
                parallel: number;
                depth: number;
                retries: number;
                hops: number;
                minutes: number;
                tokens: number;
                members: number;
            };
            jobs: {
                refs?: string[] | undefined;
                plan?: boolean | undefined;
                planApprovalVersion?: number | undefined;
                replyMode?: "answered" | "notice" | "receipt" | "request" | undefined;
                inReplyTo?: string | undefined;
                id: string;
                tid: string;
                sid: string;
                from: string;
                task: string;
                body: string;
                hop: number;
                at: number;
                phase: "cancelled" | "queued" | "received" | "sent" | "unknown";
                run: string;
            }[];
            templates: {
                id: string;
                name: string;
                roles: {
                    role: string;
                    instructions: string;
                    level: "chat" | "manage" | "read" | "work";
                    provider: string;
                    model: string;
                }[];
                leader: number;
            }[];
            paused: string[];
        };
        pluginVersion: string;
    }>;
    command(raw: Command): Promise<Result>;
}
declare module '@deepseek-ai/cordis' {
    interface Context {
        superAgentTeamRemote: TeamService;
    }
}
export declare function apply(ctx: Context): Promise<void>;
export {};
