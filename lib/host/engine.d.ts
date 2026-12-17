import { type AssignmentScope } from './missions.ts';
import { quotaUntil } from './workflow.ts';
import { type ChatPlan } from './chat.ts';
import type { Host, Output } from './runtime.ts';
import { type State, type Command, type Result, type Catalog, type Snapshot } from '../shared/schema.ts';
type Save = (s: State) => Promise<void>;
export declare function recover(s: State): void;
export declare class Engine {
    private host;
    private current;
    private save;
    private writes;
    private leases;
    private stopped;
    private ticking;
    private filling;
    private forming;
    private delay;
    private cache?;
    constructor(host: Host, current: State, save: Save);
    private catalog;
    invalidateCatalog(): void;
    snapshot(): Promise<Snapshot>;
    private write;
    observeQuota(sid: string, error: Parameters<typeof quotaUntil>[0], time: number): Promise<void>;
    workflowWrite<T>(fn: (s: State, c: Catalog) => T): Promise<T>;
    start(): Promise<void>;
    close(): Promise<unknown>;
    prepare(sid: string, goal: string): Promise<{
        sid: string;
        wid: string;
        tid: string | undefined;
        mode: "auto" | "manual" | "plan" | undefined;
        planApprovalVersion: number | undefined;
        memberProvider: string | undefined;
        setupOnly: boolean;
        retryRoster: boolean;
        retrySeat: string | undefined;
        policy: {
            target: string | undefined;
            commands: string;
            request: string;
            setupOnly: boolean;
            reuse: boolean;
            historyEngines: ("claude" | "codex" | "dsh" | "opencode" | "pi")[];
            create: boolean;
            singleNative: boolean;
            engines: ("claude" | "codex" | "dsh" | "opencode" | "pi")[];
            forbidden: ("claude" | "codex" | "dsh" | "opencode" | "pi")[];
        };
        routes: {
            engine: "claude" | "codex" | "dsh" | "opencode" | "pi";
            provider: string;
            model: string | undefined;
        }[];
        mission: string | undefined;
        request: string;
        candidates: {
            sid: string;
            wid: string;
            provider: string;
            model: string;
            invite: boolean;
            role: string;
            title: string;
            work: string | undefined;
            busy: boolean;
            skills: string;
        }[];
        prior: string[];
        prompt: string;
    }>;
    complete(p: ChatPlan, result: Output | Promise<Output>): Promise<string>;
    planResult(id: string, plan: ChatPlan): {
        id: string;
        ok: boolean;
        note: string;
    };
    memberContext(actor: string): Promise<string | undefined>;
    query(actor: string, teamId?: string): Promise<{
        session: string;
        workspace: string;
        providers: {
            id: string;
            name: string;
        }[];
        teams: {
            bot?: {
                handle: string;
                bio: string;
                avatar: string;
                accepting: boolean;
            } | undefined;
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
            waits: {
                sid: string;
                ids: string[];
                hop?: number | undefined;
                any: boolean;
                until: number;
            }[];
            missions: {
                id: string;
                title: string;
                request: string;
                created: number;
                isolated?: {
                    sid: string;
                    member: string;
                }[] | undefined;
                code?: string | undefined;
                project?: string | undefined;
                acceptedAt?: number | undefined;
                waitingAt?: number | undefined;
                waitedMs?: number | undefined;
                planning?: string | undefined;
                pending?: string | undefined;
                cancelRequested?: boolean | undefined;
                external?: string | undefined;
                draft?: boolean | undefined;
                dismissed?: boolean | undefined;
                events?: {
                    at: number;
                    text: string;
                    kind: string;
                }[] | undefined;
                source?: {
                    sid: string;
                    key: string;
                } | undefined;
                hold?: boolean | undefined;
                holdReason?: "approval-timeout" | undefined;
                accepted?: boolean | undefined;
                archived?: boolean | undefined;
            }[] | undefined;
            tasks: {
                routed?: string | undefined;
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
            messages: {
                id: string;
                at: number;
                from: string;
                to: string;
                text: string;
                nativeSeat?: string | undefined;
                task: string;
                hop: number;
            }[];
        }[];
    }>;
    command(q: Command, actor?: string, scope?: AssignmentScope): Promise<Result>;
    private deliver;
    private finish;
    tick(): Promise<void>;
}
export {};
