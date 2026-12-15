import { z } from 'zod';
export declare const parallelRun: z.ZodObject<{
    id: z.ZodUUID;
    created: z.ZodNumber;
    prompt: z.ZodString;
    repos: z.ZodArray<z.ZodObject<{
        workspace: z.ZodString;
        path: z.ZodString;
        folder: z.ZodString;
        base: z.ZodString;
        checkpoint: z.ZodOptional<z.ZodObject<{
            id: z.ZodUUID;
            files: z.ZodArray<z.ZodString>;
            candidate: z.ZodUUID;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    candidates: z.ZodArray<z.ZodObject<{
        provider: z.ZodString;
        model: z.ZodString;
        id: z.ZodUUID;
        path: z.ZodString;
        workspace: z.ZodString;
        sid: z.ZodString;
        status: z.ZodEnum<{
            cancelled: "cancelled";
            completed: "completed";
            failed: "failed";
            preparing: "preparing";
            removed: "removed";
            running: "running";
            unknown: "unknown";
        }>;
        note: z.ZodString;
        tokens: z.ZodInt;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const parallelRequest: z.ZodDiscriminatedUnion<[z.ZodObject<{
    action: z.ZodLiteral<"list">;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"start">;
    prompt: z.ZodString;
    workspaces: z.ZodArray<z.ZodString>;
    targets: z.ZodArray<z.ZodObject<{
        provider: z.ZodString;
        model: z.ZodString;
    }, z.core.$strict>>;
}, z.core.$strict>, z.ZodObject<{
    run: z.ZodUUID;
    candidate: z.ZodUUID;
    action: z.ZodLiteral<"stop">;
}, z.core.$strict>, z.ZodObject<{
    run: z.ZodUUID;
    candidate: z.ZodUUID;
    workspace: z.ZodString;
    action: z.ZodLiteral<"review">;
}, z.core.$strict>, z.ZodObject<{
    run: z.ZodUUID;
    candidate: z.ZodUUID;
    workspace: z.ZodString;
    action: z.ZodLiteral<"adopt">;
    version: z.ZodString;
    files: z.ZodArray<z.ZodString>;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"undo">;
    run: z.ZodUUID;
    workspace: z.ZodString;
    checkpoint: z.ZodUUID;
    files: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"summary">;
    run: z.ZodUUID;
}, z.core.$strict>, z.ZodObject<{
    run: z.ZodUUID;
    candidate: z.ZodUUID;
    action: z.ZodLiteral<"prepareRemoval">;
}, z.core.$strict>, z.ZodObject<{
    run: z.ZodUUID;
    candidate: z.ZodUUID;
    action: z.ZodLiteral<"remove">;
    version: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"forget">;
    run: z.ZodUUID;
}, z.core.$strict>], "action">;
export declare const parallelResult: z.ZodObject<{
    ok: z.ZodBoolean;
    note: z.ZodString;
    workspaces: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        path: z.ZodString;
    }, z.core.$strict>>;
    runs: z.ZodArray<z.ZodObject<{
        id: z.ZodUUID;
        created: z.ZodNumber;
        prompt: z.ZodString;
        repos: z.ZodArray<z.ZodObject<{
            workspace: z.ZodString;
            path: z.ZodString;
            folder: z.ZodString;
            base: z.ZodString;
            checkpoint: z.ZodOptional<z.ZodObject<{
                id: z.ZodUUID;
                files: z.ZodArray<z.ZodString>;
                candidate: z.ZodUUID;
            }, z.core.$strict>>;
        }, z.core.$strict>>;
        candidates: z.ZodArray<z.ZodObject<{
            provider: z.ZodString;
            model: z.ZodString;
            id: z.ZodUUID;
            path: z.ZodString;
            workspace: z.ZodString;
            sid: z.ZodString;
            status: z.ZodEnum<{
                cancelled: "cancelled";
                completed: "completed";
                failed: "failed";
                preparing: "preparing";
                removed: "removed";
                running: "running";
                unknown: "unknown";
            }>;
            note: z.ZodString;
            tokens: z.ZodInt;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    summary: z.ZodOptional<z.ZodArray<z.ZodObject<{
        candidate: z.ZodUUID;
        workspace: z.ZodString;
        count: z.ZodInt;
        blocked: z.ZodInt;
        note: z.ZodString;
    }, z.core.$strict>>>;
    review: z.ZodOptional<z.ZodObject<{
        run: z.ZodUUID;
        candidate: z.ZodUUID;
        workspace: z.ZodString;
        version: z.ZodString;
        changes: z.ZodArray<z.ZodObject<{
            file: z.ZodString;
            patch: z.ZodString;
            blocked: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    removal: z.ZodOptional<z.ZodObject<{
        run: z.ZodUUID;
        candidate: z.ZodUUID;
        version: z.ZodString;
        files: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ParallelRequest = z.infer<typeof parallelRequest>;
export type ParallelResult = z.infer<typeof parallelResult>;
export type ParallelRun = z.infer<typeof parallelRun>;
export type Candidate = ParallelRun['candidates'][number];
export type Repository = ParallelRun['repos'][number];
