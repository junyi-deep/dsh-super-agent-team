import type { Context } from '@deepseek-ai/cordis';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import { type UserMessage } from '@deepseek-ai/dsh-llm';
import type { Line, Link, ThreadsRequest, ThreadsResult } from '../shared/threads.ts';
import { type NativeHost } from './runtime.ts';
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        'super-team-transfer': {
            kind: 'super-team-transfer';
            form: 'notice';
            summary: string;
        };
    }
}
type Links = {
    get(id: string): Link | undefined;
    put(id: string, value: Link): Promise<void>;
};
export declare function visibleLines(events: readonly SessionEvent[]): {
    seq: number;
    origin?: string | undefined;
    localSeq?: number | undefined;
    role: "assistant" | "user";
    text: string;
    time: number;
}[];
export declare function anchor(lines: Line[]): string;
export declare function beforeCut(lines: Line[], cut: Pick<Link, 'through' | 'anchor'>): {
    seq: number;
    origin?: string | undefined;
    localSeq?: number | undefined;
    role: "assistant" | "user";
    text: string;
    time: number;
}[];
export declare function packHistory(lines: Line[], budget?: number): string;
export declare class Threads {
    private ctx;
    private host;
    private signal;
    private links;
    private grants;
    private busy;
    constructor(ctx: Context, host: NativeHost, signal: AbortSignal, links: Links);
    private lines;
    private inWorkspace;
    run(input: ThreadsRequest): Promise<ThreadsResult>;
    private ancestry;
    recall(sid: string, query: string, before?: number): Promise<string>;
    prepare(agent: Awaited<ReturnType<NativeHost['agent']>>, input: UserMessage, signal: AbortSignal, selected: {
        provider: string;
        model: string;
    }): Promise<{
        extra: UserMessage[];
        input: UserMessage;
    }>;
}
export {};
