import type { Context } from '@deepseek-ai/cordis';
import { type Session } from '@deepseek-ai/dsh-session';
import { type HistoryRequest, type HistoryResult, type HistorySnapshot } from '../shared/history.ts';
import { type HistoryFile } from './history-files.ts';
import type { NativeHost } from './runtime.ts';
declare const record = "plugin:dsh-super-agent-team/history";
declare const notice = "super-agent-history";
declare module '@deepseek-ai/dsh-session' {
    interface PluginRecordMap {
        [record]: HistorySnapshot;
    }
}
declare module '@deepseek-ai/dsh-llm' {
    interface MessageSourceMap {
        [notice]: {
            kind: typeof notice;
            form: 'notice';
            summary: string;
        };
    }
}
type List = Extract<HistoryRequest, {
    action: 'list';
}>;
type Bindings = Map<string, string>;
export declare function pendingHistory(session: Session, currentProvider: string): ({
    source: {
        kind: "super-agent-history";
        form: "notice";
        summary: string;
    };
    content: {
        type: "text";
        text: string;
    }[];
} & Pick<import("@deepseek-ai/dsh-llm").UserMessage, "id" | "role">) | undefined;
export declare function historyRows(files: Iterable<HistoryFile>, request: List, assigned: Bindings, archived: ReadonlySet<string>): {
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
};
export declare class SessionHistory {
    private ctx;
    private host;
    private home;
    private cache?;
    private inflight;
    private bound;
    constructor(ctx: Context, host: Pick<NativeHost, 'models' | 'agent' | 'rename'>, home?: string);
    private workspaces;
    private bindings;
    private existing;
    private commit;
    run(input: HistoryRequest): Promise<HistoryResult>;
}
export {};
