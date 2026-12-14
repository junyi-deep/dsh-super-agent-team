import type { Context } from '@deepseek-ai/cordis';
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session';
import type { Catalog, Command, Child } from '../shared/schema.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'super-agent-team': {
            kind: 'super-agent-team';
            run: string;
            sender: string;
        };
    }
}
export interface Output {
    status: 'completed' | 'failed' | 'unknown' | 'cancelled';
    text: string;
    tokens: number;
    proof: string;
}
export interface Handle {
    stop: () => boolean;
    finished: Promise<Output>;
}
export interface Host {
    catalog(): Promise<Catalog>;
    models(provider: string): Promise<string[]>;
    create(q: Command): Promise<string>;
    history(id: string): Promise<string>;
    rename?(id: string, title: string): Promise<void>;
    children(id: string): Promise<Child[]>;
    send(id: string, body: string, from: string, provider: string, valid: () => boolean, run?: string): Promise<Handle | undefined>;
    receipt?(id: string, run: string): Promise<Output | undefined>;
}
export declare function excerpt(entries: {
    role: string;
    text: string;
}[], budget?: number): string;
export declare function deliveryText(content: readonly {
    type: string;
    text?: string;
}[]): string;
export declare function route(s: string): string;
export declare function readTurn(events: readonly SessionEvent[], messageId: string): Output;
export declare class NativeHost implements Host {
    private ctx;
    private signal;
    private projections?;
    constructor(ctx: Context, signal: AbortSignal, projections?: import('./projection.ts').NativeChildren | undefined);
    catalog(): Promise<Catalog>;
    models(provider: string): Promise<string[]>;
    create(q: Command): Promise<SessionId>;
    agent(id: string): Promise<import("@deepseek-ai/dsh-agent").Agent>;
    rename(id: string, title: string): Promise<void>;
    children(id: string): Promise<{
        id: SessionId;
        parent: SessionId;
        depth: number;
        mode: string;
        label: string;
        activity: "corrupt" | "inactive" | "running" | "unavailable" | "unsupported";
    }[]>;
    history(id: string): Promise<string>;
    receipt(id: string, run: string): Promise<Output | undefined>;
    send(id: string, body: string, from: string, provider: string, valid: () => boolean, run?: string): Promise<Handle | undefined>;
}
