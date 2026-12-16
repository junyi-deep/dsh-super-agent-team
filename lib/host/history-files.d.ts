import type { HistorySnapshot } from '../shared/history.ts';
type Kernel = HistorySnapshot['agent'];
export type HistoryFile = {
    snapshot: HistorySnapshot;
    title: string;
    updated: number;
    path: string;
};
export type HistoryRoots = Map<string, string>;
export declare const digest: (value: unknown) => string;
export declare const sourceKey: (agent: Kernel, nativeId: string) => string;
export declare function visibleText(text: string): string;
export declare function regular(path: string): Promise<import("fs").Stats | undefined>;
export declare function records(path: string, limit: number): AsyncGenerator<string | null, void, unknown>;
export declare function reread(file: HistoryFile, roots: HistoryRoots): Promise<HistoryFile | undefined>;
export declare function scanHistory(home: string, roots: HistoryRoots): Promise<{
    files: Map<string, HistoryFile>;
    warning: string;
}>;
export {};
