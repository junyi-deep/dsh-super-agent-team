import { z } from 'zod';
export declare const threadsRequest: z.ZodDiscriminatedUnion<[z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"find">;
    query: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"timeline">;
}, z.core.$strict>, z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"preview">;
    target: z.ZodString;
    before: z.ZodOptional<z.ZodInt>;
    combined: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>, z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"reference">;
    target: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"branch">;
    provider: z.ZodString;
    model: z.ZodString;
    through: z.ZodOptional<z.ZodInt>;
}, z.core.$strict>, z.ZodObject<{
    sid: z.ZodString;
    action: z.ZodLiteral<"delegate">;
    provider: z.ZodString;
    model: z.ZodString;
}, z.core.$strict>], "action">;
export declare const line: z.ZodObject<{
    seq: z.ZodInt;
    origin: z.ZodOptional<z.ZodString>;
    localSeq: z.ZodOptional<z.ZodInt>;
    role: z.ZodEnum<{
        assistant: "assistant";
        user: "user";
    }>;
    text: z.ZodString;
    time: z.ZodNumber;
}, z.core.$strip>;
export declare const link: z.ZodObject<{
    from: z.ZodString;
    through: z.ZodInt;
    anchor: z.ZodString;
    workspace: z.ZodString;
    created: z.ZodNumber;
    provider: z.ZodString;
    model: z.ZodString;
}, z.core.$strip>;
export declare const threadRow: z.ZodObject<{
    id: z.ZodString;
    wid: z.ZodString;
    title: z.ZodString;
    provider: z.ZodString;
    model: z.ZodString;
    running: z.ZodBoolean;
    blank: z.ZodOptional<z.ZodBoolean>;
    archived: z.ZodBoolean;
    pending: z.ZodNumber;
    child: z.ZodBoolean;
    workspace: z.ZodString;
    link: z.ZodOptional<z.ZodObject<{
        from: z.ZodString;
        through: z.ZodInt;
        anchor: z.ZodString;
        workspace: z.ZodString;
        created: z.ZodNumber;
        provider: z.ZodString;
        model: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const threadsResult: z.ZodObject<{
    ok: z.ZodBoolean;
    note: z.ZodOptional<z.ZodString>;
    sid: z.ZodOptional<z.ZodString>;
    token: z.ZodOptional<z.ZodString>;
    rows: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        wid: z.ZodString;
        title: z.ZodString;
        provider: z.ZodString;
        model: z.ZodString;
        running: z.ZodBoolean;
        blank: z.ZodOptional<z.ZodBoolean>;
        archived: z.ZodBoolean;
        pending: z.ZodNumber;
        child: z.ZodBoolean;
        workspace: z.ZodString;
        link: z.ZodOptional<z.ZodObject<{
            from: z.ZodString;
            through: z.ZodInt;
            anchor: z.ZodString;
            workspace: z.ZodString;
            created: z.ZodNumber;
            provider: z.ZodString;
            model: z.ZodString;
        }, z.core.$strip>>;
    }, z.core.$strip>>>;
    lines: z.ZodOptional<z.ZodArray<z.ZodObject<{
        seq: z.ZodInt;
        origin: z.ZodOptional<z.ZodString>;
        localSeq: z.ZodOptional<z.ZodInt>;
        role: z.ZodEnum<{
            assistant: "assistant";
            user: "user";
        }>;
        text: z.ZodString;
        time: z.ZodNumber;
    }, z.core.$strip>>>;
    earlier: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>;
export type Link = z.infer<typeof link>;
export type ThreadRow = z.infer<typeof threadRow>;
export type Line = z.infer<typeof line>;
export type ThreadsRequest = z.infer<typeof threadsRequest>;
export type ThreadsResult = z.infer<typeof threadsResult>;
export declare function mention(id: string, title: string): string;
