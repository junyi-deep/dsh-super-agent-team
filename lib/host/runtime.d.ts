import type { Context } from '@deepseek-ai/cordis';
import type { SessionId, SessionEvent } from '@deepseek-ai/dsh-session';
import type { Catalog, Command, Child } from '../shared/schema.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'super-agent-team': {
            kind: 'super-agent-team';
            run: string;
            sender: string;
            form?: 'relay';
            senderSessionId?: string;
            botHandle?: string;
        };
    }
}
export interface Output {
    quotaUntil?: number;
    failureHint?: string;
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
    defaultModel?(): {
        provider: string;
        model: string;
    };
    models(provider: string): Promise<string[]>;
    create(q: Command): Promise<string>;
    history(id: string): Promise<string>;
    rename?(id: string, title: string): Promise<void>;
    children(id: string): Promise<Child[]>;
    send(id: string, body: string, from: string, provider: string, valid: () => boolean, run?: string, direct?: {
        handle: string;
    }): Promise<Handle | undefined>;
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
type PermissionJournal = {
    auditTimeline(sid: string, request: {
        view: 'operations';
        newestFirst: true;
        limit: number;
        beforeSeq?: number;
        snapshotHead?: number;
    }): Promise<{
        sessionId: string;
        entries: readonly {
            kind: string;
            summaryCode: string;
            status: string | null;
            time: number;
        }[];
        snapshotHead: number | null;
        nextCursor: number | null;
        unreadableRecords: number;
        hasMore: boolean;
    }>;
};
export declare function verifyPermissions(journal: PermissionJournal | undefined, sid: string, events: readonly SessionEvent[], messageId: string, out: Output): Promise<Output>;
export declare class NativeHost implements Host {
    private ctx;
    private signal;
    private projections?;
    constructor(ctx: Context, signal: AbortSignal, projections?: import('./projection.ts').NativeChildren | undefined);
    defaultModel(): import("@deepseek-ai/dsh-agent").ModelSelection;
    catalog(includePending?: boolean): Promise<Catalog>;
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
    result(id: string, events: readonly SessionEvent[], messageId: string, provider?: string): Promise<Output>;
    receipt(id: string, run: string): Promise<Output | undefined>;
    send(id: string, body: string, from: string, provider: string, valid: () => boolean, run?: string, direct?: {
        handle: string;
    }): Promise<Handle | undefined>;
}
export {};
