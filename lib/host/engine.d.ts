import { type ChatPlan } from './chat.ts';
import type { Host, Output } from './runtime.ts';
import { type State, type Command, type Result, type Snapshot } from '../shared/schema.ts';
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
    private delay;
    private cache?;
    constructor(host: Host, current: State, save: Save);
    private catalog;
    snapshot(): Promise<Snapshot>;
    private write;
    start(): Promise<void>;
    close(): Promise<unknown>;
    prepare(sid: string, goal: string): Promise<{
        sid: string;
        wid: string;
        tid: string | undefined;
        mode: "auto" | "manual" | "plan" | undefined;
        mission: string | undefined;
        request: string;
        candidates: {
            sid: string;
            wid: string;
            provider: string;
            role: string;
            title: string;
            work: string | undefined;
            busy: boolean;
            skills: string;
        }[];
        prior: string[];
        prompt: string;
    }>;
    complete(p: ChatPlan, out: Output): Promise<string>;
    query(actor: string, teamId?: string): Promise<{
        session: string;
        workspace: string;
        providers: {
            id: string;
            name: string;
        }[];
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
            waits: {
                sid: string;
                ids: string[];
                hop?: number | undefined;
                any: boolean;
                until: number;
            }[];
            messages: {
                id: string;
                at: number;
                from: string;
                to: string;
                text: string;
                task: string;
                hop: number;
            }[];
        }[];
    }>;
    command(q: Command, actor?: string): Promise<Result>;
    private deliver;
    private finish;
    tick(): Promise<void>;
}
export {};
