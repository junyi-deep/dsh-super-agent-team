import { type State, type Catalog, type Team } from '../shared/schema.ts';
export declare function chatGoal(source: {
    kind: string;
    principal?: {
        kind: string;
    };
}, input: string): string | undefined;
export declare function prepareChat(s: State, c: Catalog, sid: string, goal: string): {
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
};
export type ChatPlan = ReturnType<typeof prepareChat>;
export declare function commitChat(s: State, c: Catalog, p: ChatPlan, reply: string): string;
export declare function planFailure(t: Team, reason: string): void;
