export declare function localClaudeUsage(root: string, sid: string, wid: string, cwd: string, home?: string): Promise<{
    input: number;
    read: number;
    write: number;
    output: number;
} | null>;
