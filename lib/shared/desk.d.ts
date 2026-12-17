import { z } from 'zod';
export declare const botProfile: z.ZodObject<{
    handle: z.ZodString;
    bio: z.ZodString;
    avatar: z.ZodString;
    accepting: z.ZodBoolean;
}, z.core.$strip>;
export type BotProfile = z.infer<typeof botProfile>;
export declare const botDirectory: z.ZodArray<z.ZodObject<{
    id: z.ZodString;
    leader: z.ZodString;
    handle: z.ZodString;
    name: z.ZodString;
    avatar: z.ZodOptional<z.ZodString>;
    bio: z.ZodString;
    reason: z.ZodString;
    provider: z.ZodString;
}, z.core.$strip>>;
export type BotDirectory = z.infer<typeof botDirectory>;
export declare const deskAction: z.ZodUnion<readonly [z.ZodObject<{
    action: z.ZodLiteral<"address">;
    sid: z.ZodString;
    key: z.ZodString;
    handle: z.ZodString;
    tid: z.ZodString;
    text: z.ZodString;
}, z.core.$strip>, z.ZodObject<{
    tid: z.ZodString;
    revision: z.ZodInt;
    action: z.ZodLiteral<"resolveCancel">;
    mid: z.ZodString;
    cancel: z.ZodBoolean;
}, z.core.$strip>, z.ZodObject<{
    tid: z.ZodString;
    revision: z.ZodInt;
    action: z.ZodLiteral<"bot">;
    bot: z.ZodObject<{
        handle: z.ZodString;
        bio: z.ZodString;
        avatar: z.ZodString;
        accepting: z.ZodBoolean;
    }, z.core.$strip>;
}, z.core.$strip>, z.ZodObject<{
    tid: z.ZodString;
    revision: z.ZodInt;
    action: z.ZodLiteral<"create">;
    text: z.ZodString;
    draft: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strip>, z.ZodObject<{
    tid: z.ZodString;
    revision: z.ZodInt;
    action: z.ZodLiteral<"append">;
    mid: z.ZodString;
    text: z.ZodString;
}, z.core.$strip>, z.ZodObject<{
    tid: z.ZodString;
    revision: z.ZodInt;
    action: z.ZodEnum<{
        dismiss: "dismiss";
        start: "start";
    }>;
    mid: z.ZodString;
}, z.core.$strip>, z.ZodObject<{
    action: z.ZodLiteral<"project">;
    value: z.ZodDiscriminatedUnion<[z.ZodObject<{
        name: z.ZodString;
        prefix: z.ZodString;
        description: z.ZodString;
        workspaces: z.ZodArray<z.ZodString>;
        teams: z.ZodArray<z.ZodString>;
        action: z.ZodLiteral<"project">;
        revision: z.ZodInt;
        id: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"removeProject">;
        revision: z.ZodInt;
        id: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"organize">;
        revision: z.ZodInt;
        mid: z.ZodString;
        project: z.ZodOptional<z.ZodString>;
        after: z.ZodArray<z.ZodObject<{
            mid: z.ZodString;
            summary: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>, z.ZodObject<{
        scope: z.ZodEnum<{
            bot: "bot";
            mission: "mission";
            project: "project";
            team: "team";
        }>;
        target: z.ZodString;
        text: z.ZodString;
        action: z.ZodLiteral<"note">;
        revision: z.ZodInt;
        id: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"forgetNote">;
        revision: z.ZodInt;
        id: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"starter">;
        revision: z.ZodInt;
        key: z.ZodEnum<{
            release: "release";
            research: "research";
            review: "review";
        }>;
    }, z.core.$strict>], "action">;
    revision: z.ZodInt;
}, z.core.$strip>, z.ZodObject<{
    action: z.ZodLiteral<"intake">;
    value: z.ZodDiscriminatedUnion<[z.ZodObject<{
        channel: z.ZodString;
        tenant: z.ZodString;
        account: z.ZodString;
        kind: z.ZodEnum<{
            dm: "dm";
            group: "group";
        }>;
        conversation: z.ZodString;
        thread: z.ZodOptional<z.ZodString>;
        sender: z.ZodString;
        action: z.ZodLiteral<"connect">;
        botId: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"pause">;
        id: z.ZodString;
        paused: z.ZodBoolean;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"revoke">;
        id: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"retry">;
        id: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"resolve">;
        id: z.ZodString;
        sent: z.ZodBoolean;
    }, z.core.$strict>, z.ZodObject<{
        action: z.ZodLiteral<"share">;
        id: z.ZodString;
        text: z.ZodString;
    }, z.core.$strict>], "action">;
    revision: z.ZodInt;
}, z.core.$strip>]>;
export type DeskAction = z.infer<typeof deskAction>;
export declare const desk: z.ZodObject<{
    revision: z.ZodInt;
    bots: z.ZodArray<z.ZodObject<{
        handle: z.ZodString;
        bio: z.ZodString;
        avatar: z.ZodString;
        accepting: z.ZodBoolean;
        tid: z.ZodString;
        activity: z.ZodString;
        available: z.ZodBoolean;
        reason: z.ZodString;
        routes: z.ZodInt;
    }, z.core.$strip>>;
    cards: z.ZodArray<z.ZodObject<{
        tid: z.ZodString;
        mid: z.ZodString;
        code: z.ZodString;
        title: z.ZodString;
        project: z.ZodString;
        source: z.ZodString;
        at: z.ZodNumber;
        created: z.ZodNumber;
        done: z.ZodInt;
        total: z.ZodInt;
        status: z.ZodString;
        group: z.ZodEnum<{
            archived: "archived";
            attention: "attention";
            done: "done";
            running: "running";
            todo: "todo";
        }>;
        reason: z.ZodString;
        activity: z.ZodString;
        pending: z.ZodBoolean;
        deliveryError: z.ZodBoolean;
        tokens: z.ZodNumber;
    }, z.core.$strip>>;
    issues: z.ZodArray<z.ZodObject<{
        tid: z.ZodString;
        mid: z.ZodString;
        task: z.ZodString;
        taskTitle: z.ZodOptional<z.ZodString>;
        sid: z.ZodString;
        reason: z.ZodString;
        at: z.ZodNumber;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type Desk = z.infer<typeof desk>;
export type Card = Desk['cards'][number];
