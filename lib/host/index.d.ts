import { Threads } from './threads.ts';
import { type ThreadsRequest } from '../shared/threads.ts';
import { Parallel } from './parallel.ts';
import type { ParallelRequest } from '../shared/parallel.ts';
import type { WorkflowRequest } from '../shared/workflow.ts';
import { SessionHistory } from './history.ts';
import type { HistoryRequest } from '../shared/history.ts';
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
    private histories;
    private parallelRuns;
    private threadsService;
    private notices;
    constructor(ctx: Context, engine: Engine, histories: SessionHistory, parallelRuns: Parallel, threadsService: Threads, notices: Map<string, Promise<Result | null>>);
    private owner;
    history(request: HistoryRequest): Promise<{
        kind: "list";
        rows: {
            id: string;
            workspace: string;
            agent: "claude" | "codex" | "opencode" | "pi";
            title: string;
            updated: number;
            excerpt: string;
            sid?: string | undefined;
            archived?: boolean | undefined;
        }[];
        total: number;
        workspaces: {
            id: string;
            label: string;
        }[];
        warning: string;
    } | {
        kind: "preview";
        row: {
            id: string;
            workspace: string;
            agent: "claude" | "codex" | "opencode" | "pi";
            title: string;
            updated: number;
            excerpt: string;
            sid?: string | undefined;
            archived?: boolean | undefined;
        };
        snapshot: {
            id: string;
            workspace: string;
            agent: "claude" | "codex" | "opencode" | "pi";
            nativeId: string;
            messages: {
                role: "assistant" | "user";
                text: string;
            }[];
            truncated: boolean;
        };
        revision: string;
        models: string[];
    } | {
        kind: "opened";
        sid: string;
    } | {
        kind: "error";
        note: string;
    }>;
    workflow(request: WorkflowRequest): Promise<{
        ok: boolean;
        note: string;
        id?: string | undefined;
        queue?: {
            id: string;
            version: string;
            text: string;
            editable: boolean;
            steerable: boolean;
            steering: boolean;
        }[] | undefined;
    }>;
    parallel(request: ParallelRequest): Promise<{
        ok: boolean;
        note: string;
        workspaces: {
            id: string;
            title: string;
            path: string;
        }[];
        runs: {
            id: string;
            created: number;
            prompt: string;
            repos: {
                workspace: string;
                path: string;
                folder: string;
                base: string;
                checkpoint?: {
                    id: string;
                    files: string[];
                    candidate: string;
                } | undefined;
            }[];
            candidates: {
                provider: string;
                model: string;
                id: string;
                path: string;
                workspace: string;
                sid: string;
                status: "cancelled" | "completed" | "failed" | "preparing" | "removed" | "running" | "unknown";
                note: string;
                tokens: number;
            }[];
        }[];
        summary?: {
            candidate: string;
            workspace: string;
            count: number;
            blocked: number;
            note: string;
        }[] | undefined;
        review?: {
            run: string;
            candidate: string;
            workspace: string;
            version: string;
            changes: {
                file: string;
                patch: string;
                blocked: string;
            }[];
        } | undefined;
        removal?: {
            run: string;
            candidate: string;
            version: string;
            files: string[];
        } | undefined;
    }>;
    threads(request: ThreadsRequest): Promise<{
        ok: boolean;
        note?: string | undefined;
        sid?: string | undefined;
        token?: string | undefined;
        rows?: {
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
            workspace: string;
            link?: {
                from: string;
                through: number;
                anchor: string;
                workspace: string;
                created: number;
                provider: string;
                model: string;
            } | undefined;
        }[] | undefined;
        lines?: {
            seq: number;
            origin?: string | undefined;
            localSeq?: number | undefined;
            role: "assistant" | "user";
            text: string;
            time: number;
        }[] | undefined;
        earlier?: boolean | undefined;
    }>;
    scanAgents(): Promise<never[] | {
        id: string;
        cli: string;
        found: boolean;
        path: string | undefined;
    }[]>;
    claudeUsage({ sid }: {
        sid: string;
    }): Promise<{
        input: number;
        read: number;
        write: number;
        output: number;
    } | null>;
    commandPreview({ sid, provider }: {
        sid: string;
        provider: string;
    }): Promise<{
        name: string;
        description: string;
        kind: "command" | "skill";
    }[] | null>;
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
            workflows?: {
                groups: {
                    sid: string;
                    name: string;
                }[];
                holds: {
                    sid: string;
                    reason: "quota" | "snooze";
                    until: number;
                }[];
                flows: {
                    name: string;
                    team: string;
                    trigger: {
                        kind: "timer";
                        at: number;
                        interval: number;
                    } | {
                        kind: "task";
                        task: string;
                        phase: "done" | "failed";
                    } | {
                        kind: "message";
                        match: string;
                    } | {
                        kind: "manual";
                    };
                    approvalMinutes: number;
                    id: string;
                    steps: {
                        sid: string;
                        text: string;
                        review: "human" | "self";
                        wid: string;
                        provider: string;
                    }[];
                    approvalVersion?: number | undefined;
                    cursor?: string | undefined;
                    sequence?: number | undefined;
                    paused: boolean;
                    history: {
                        mission: string;
                        at: number;
                    }[];
                    phase: "active" | "armed" | "blocked" | "done";
                    note: string;
                    expired: boolean;
                }[];
            } | undefined;
            revision: number;
            teams: {
                missions?: {
                    id: string;
                    title: string;
                    request: string;
                    created: number;
                    source?: {
                        sid: string;
                        key: string;
                    } | undefined;
                    hold?: boolean | undefined;
                    holdReason?: "approval-timeout" | undefined;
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
