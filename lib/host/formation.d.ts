import { type Catalog, type Command, type Engine, type Row, type State, type Team } from '../shared/schema.ts';
export declare function formationGoal(raw: string): string | undefined;
export declare function formationPolicy(goal: string): {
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
type Policy = ReturnType<typeof formationPolicy>;
export declare function sessionAccess(s: State, c: Catalog, team: Team | undefined, lead: Row, policy: Policy): {
    selected: Set<{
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
    }>;
    allowed: (r: Row) => boolean;
};
export interface Slot {
    role: string;
    engine: Engine;
}
export declare const slotKey: (slot: Slot) => string;
export declare const nativeProvider: (provider: string) => boolean;
export declare function soleNativeCatalog(providers: Catalog['providers'], models: (id: string) => Promise<string[]>): Promise<{
    engine: 'dsh';
    provider: string;
    model: string | undefined;
} | undefined>;
export declare function allowedProviders(lead: Row, team: Team | undefined, policy: Policy, providers: Catalog['providers'], fallback?: {
    provider: string;
    model: string;
}): {
    engine: "claude" | "codex" | "dsh" | "opencode" | "pi";
    provider: string;
    model: string | undefined;
}[];
export declare function workerRequest(models: string[], wid: string, route: ReturnType<typeof allowedProviders>[number], role: string): Command;
export {};
