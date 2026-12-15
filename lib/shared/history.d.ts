import { z } from 'zod';
export declare const historyEngines: readonly ['claude', 'codex', 'opencode', 'pi'];
export declare const historyRequest: z.ZodDiscriminatedUnion<[z.ZodObject<{
    action: z.ZodLiteral<"list">;
    agent: z.ZodOptional<z.ZodEnum<{
        claude: "claude";
        codex: "codex";
        opencode: "opencode";
        pi: "pi";
    }>>;
    query: z.ZodOptional<z.ZodString>;
    workspace: z.ZodOptional<z.ZodString>;
    since: z.ZodOptional<z.ZodInt>;
    before: z.ZodOptional<z.ZodInt>;
    offset: z.ZodOptional<z.ZodInt>;
    refresh: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    workspace: z.ZodString;
    action: z.ZodLiteral<"preview">;
}, z.core.$strict>, z.ZodObject<{
    id: z.ZodString;
    workspace: z.ZodString;
    action: z.ZodLiteral<"import">;
    revision: z.ZodString;
    model: z.ZodString;
}, z.core.$strict>], "action">;
declare const row: z.ZodObject<{
    id: z.ZodString;
    workspace: z.ZodString;
    agent: z.ZodEnum<{
        claude: "claude";
        codex: "codex";
        opencode: "opencode";
        pi: "pi";
    }>;
    title: z.ZodString;
    updated: z.ZodNumber;
    excerpt: z.ZodString;
    sid: z.ZodOptional<z.ZodString>;
    archived: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
export declare const historySnapshot: z.ZodObject<{
    id: z.ZodString;
    workspace: z.ZodString;
    agent: z.ZodEnum<{
        claude: "claude";
        codex: "codex";
        opencode: "opencode";
        pi: "pi";
    }>;
    nativeId: z.ZodString;
    messages: z.ZodArray<z.ZodObject<{
        role: z.ZodEnum<{
            assistant: "assistant";
            user: "user";
        }>;
        text: z.ZodString;
    }, z.core.$strict>>;
    truncated: z.ZodBoolean;
}, z.core.$strict>;
export declare const historyResult: z.ZodDiscriminatedUnion<[z.ZodObject<{
    kind: z.ZodLiteral<"list">;
    rows: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        workspace: z.ZodString;
        agent: z.ZodEnum<{
            claude: "claude";
            codex: "codex";
            opencode: "opencode";
            pi: "pi";
        }>;
        title: z.ZodString;
        updated: z.ZodNumber;
        excerpt: z.ZodString;
        sid: z.ZodOptional<z.ZodString>;
        archived: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    total: z.ZodInt;
    workspaces: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
    }, z.core.$strict>>;
    warning: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"preview">;
    row: z.ZodObject<{
        id: z.ZodString;
        workspace: z.ZodString;
        agent: z.ZodEnum<{
            claude: "claude";
            codex: "codex";
            opencode: "opencode";
            pi: "pi";
        }>;
        title: z.ZodString;
        updated: z.ZodNumber;
        excerpt: z.ZodString;
        sid: z.ZodOptional<z.ZodString>;
        archived: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>;
    snapshot: z.ZodObject<{
        id: z.ZodString;
        workspace: z.ZodString;
        agent: z.ZodEnum<{
            claude: "claude";
            codex: "codex";
            opencode: "opencode";
            pi: "pi";
        }>;
        nativeId: z.ZodString;
        messages: z.ZodArray<z.ZodObject<{
            role: z.ZodEnum<{
                assistant: "assistant";
                user: "user";
            }>;
            text: z.ZodString;
        }, z.core.$strict>>;
        truncated: z.ZodBoolean;
    }, z.core.$strict>;
    revision: z.ZodString;
    models: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"opened">;
    sid: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    kind: z.ZodLiteral<"error">;
    note: z.ZodString;
}, z.core.$strict>], "kind">;
export type HistoryRequest = z.infer<typeof historyRequest>;
export type HistoryResult = z.infer<typeof historyResult>;
export type HistorySnapshot = z.infer<typeof historySnapshot>;
export type HistoryRow = z.infer<typeof row>;
export declare const historyPage = 16;
export {};
