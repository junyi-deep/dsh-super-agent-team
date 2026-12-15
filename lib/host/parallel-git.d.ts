import type { Repository } from '../shared/parallel.ts';
export declare class ParallelError extends Error {
}
export declare function check(value: unknown, note: string): asserts value;
export declare function fingerprint(value: unknown): string;
export declare function exists(path: string): Promise<import("fs").Stats | undefined>;
export declare function exact(path: string): Promise<void>;
export declare function clean(path: string, allowed?: string[]): Promise<void>;
export declare function head(path: string): Promise<string>;
export declare function tree(root: string, repo: Repository): string;
export declare function addTree(root: string, repo: Repository): Promise<void>;
export declare function verifyTree(root: string, repo: Repository): Promise<string>;
export type Change = {
    file: string;
    patch: string;
    blocked: string;
    before: string;
    after: string;
};
export declare function reviewTree(root: string, repo: Repository): Promise<{
    changes: Change[];
    version: string;
}>;
export type Receipt = Pick<Change, 'file' | 'before' | 'after'>;
export declare function checkFiles(path: string, base: string, files: Receipt[], key: 'before' | 'after'): Promise<void>;
export declare function applyChanges(path: string, patch: string, reverse: boolean, verify: () => Promise<void>): Promise<void>;
export declare function removable(root: string, repo: Repository): Promise<{
    changes: Change[];
    version: string;
}>;
export declare function removeTree(root: string, repo: Repository, version: string): Promise<void>;
