import { type Slot } from './formation.ts';
import { type State, type Catalog, type Result, type Team } from '../shared/schema.ts';
import type { Output } from './runtime.ts';
export declare function chatGoal(source: {
    kind: string;
    principal?: {
        kind: string;
    };
}, input: string): string | undefined;
export declare function prepareChat(s: State, c: Catalog, sid: string, goal: string, fallback?: {
    provider: string;
    model: string;
}): {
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
};
export type ChatPlan = ReturnType<typeof prepareChat>;
export declare function failedPlanNotice(plan: ChatPlan, out?: Output, draft?: string): Result;
export declare function continuationNotice(previous: Result | null, input: string): Result | null;
export declare function parseRows(p: ChatPlan, reply: string): {
    unit: string | undefined;
    title: string;
    worker: {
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
    } | undefined;
    slot: Slot | undefined;
    deps: string;
    text: string;
}[];
export type Filled = Map<string, {
    sid: string;
    provider: string;
}>;
export declare function openChat(s: State, c: Catalog, p: ChatPlan, rows?: ReturnType<typeof parseRows>): {
    bot?: {
        handle: string;
        bio: string;
        avatar: string;
        accepting: boolean;
    } | undefined;
    missions?: {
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
        nativeSeat?: string | undefined;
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
};
export declare function commitChat(s: State, c: Catalog, p: ChatPlan, reply: string | ReturnType<typeof parseRows>, filled?: Filled): string;
export declare function planFailure(t: Team, reason: string): void;
