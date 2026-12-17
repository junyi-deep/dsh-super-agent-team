import { z } from 'zod';
/** @deprecated Parsing v1 input is for compatibility only. The management endpoint has been removed. */
export declare const intakeAction: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
export type IntakeAction = z.infer<typeof intakeAction>;
declare const route: z.ZodObject<{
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
    id: z.ZodString;
    botId: z.ZodString;
    target: z.ZodString;
    digest: z.ZodString;
    paused: z.ZodBoolean;
    revoked: z.ZodBoolean;
}, z.core.$strict>;
declare const ticket: z.ZodObject<{
    id: z.ZodString;
    botId: z.ZodString;
    routeId: z.ZodString;
    thread: z.ZodOptional<z.ZodString>;
    mission: z.ZodString;
    code: z.ZodString;
    replyRef: z.ZodString;
    status: z.ZodString;
    at: z.ZodNumber;
}, z.core.$strip>;
declare const delivery: z.ZodObject<{
    id: z.ZodString;
    ticketId: z.ZodString;
    routeId: z.ZodString;
    botId: z.ZodString;
    mission: z.ZodString;
    state: z.ZodEnum<{
        blocked: "blocked";
        failed: "failed";
        pending: "pending";
        sending: "sending";
        sent: "sent";
        unknown: "unknown";
    }>;
    kind: z.ZodEnum<{
        status: "status";
        summary: "summary";
    }>;
    text: z.ZodString;
    at: z.ZodNumber;
    lease: z.ZodString;
    expires: z.ZodNumber;
}, z.core.$strip>;
export declare const intakeSchema: z.ZodObject<{
    routes: z.ZodArray<z.ZodObject<{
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
        id: z.ZodString;
        botId: z.ZodString;
        target: z.ZodString;
        digest: z.ZodString;
        paused: z.ZodBoolean;
        revoked: z.ZodBoolean;
    }, z.core.$strict>>;
    tickets: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        botId: z.ZodString;
        routeId: z.ZodString;
        thread: z.ZodOptional<z.ZodString>;
        mission: z.ZodString;
        code: z.ZodString;
        replyRef: z.ZodString;
        status: z.ZodString;
        at: z.ZodNumber;
    }, z.core.$strip>>;
    receipts: z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        fingerprint: z.ZodString;
        ticketId: z.ZodString;
    }, z.core.$strip>>;
    outbox: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        ticketId: z.ZodString;
        routeId: z.ZodString;
        botId: z.ZodString;
        mission: z.ZodString;
        state: z.ZodEnum<{
            blocked: "blocked";
            failed: "failed";
            pending: "pending";
            sending: "sending";
            sent: "sent";
            unknown: "unknown";
        }>;
        kind: z.ZodEnum<{
            status: "status";
            summary: "summary";
        }>;
        text: z.ZodString;
        at: z.ZodNumber;
        lease: z.ZodString;
        expires: z.ZodNumber;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type IntakeRoute = z.infer<typeof route>;
export type IntakeTicket = z.infer<typeof ticket>;
export type IntakeDelivery = z.infer<typeof delivery>;
export type Intake = z.infer<typeof intakeSchema>;
export declare const intakeSource: z.ZodObject<{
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
    token: z.ZodString;
}, z.core.$strict>;
export declare const intakeStatus: z.ZodObject<{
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
    token: z.ZodString;
    ref: z.ZodString;
}, z.core.$strict>;
export declare const intakeCreate: z.ZodObject<{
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
    token: z.ZodString;
    messageId: z.ZodString;
    fromBot: z.ZodLiteral<false>;
    text: z.ZodString;
    replyRef: z.ZodString;
    targetBotId: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const intakeAppend: z.ZodObject<{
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
    token: z.ZodString;
    messageId: z.ZodString;
    fromBot: z.ZodLiteral<false>;
    ref: z.ZodString;
    text: z.ZodString;
}, z.core.$strict>;
export declare const intakeCancel: z.ZodObject<{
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
    token: z.ZodString;
    messageId: z.ZodString;
    fromBot: z.ZodLiteral<false>;
    ref: z.ZodString;
}, z.core.$strict>;
export declare const intakeAck: z.ZodObject<{
    token: z.ZodString;
    deliveryId: z.ZodString;
    lease: z.ZodString;
    state: z.ZodEnum<{
        duplicate: "duplicate";
        failed: "failed";
        sent: "sent";
        "stale-route": "stale-route";
        unknown: "unknown";
    }>;
}, z.core.$strict>;
type Status = {
    ticketId: string;
    code: string;
    status: string;
};
export type IntakeReceipt = Status & {
    state: 'accepted' | 'duplicate';
};
/** @deprecated External intake is retired. The service exposes no routes or deliveries. */
export interface BotInbox {
    readonly version: 1;
    listBots(input: z.infer<typeof intakeSource>): Promise<{
        botId: string;
        handle: string;
        accepting: boolean;
    }[]>;
    accept(input: z.infer<typeof intakeCreate>): Promise<IntakeReceipt>;
    append(input: z.infer<typeof intakeAppend>): Promise<IntakeReceipt>;
    requestCancel(input: z.infer<typeof intakeCancel>): Promise<IntakeReceipt>;
    getStatus(input: z.infer<typeof intakeStatus>): Promise<Status>;
    poll(token: string): Promise<{
        deliveryId: string;
        lease: string;
        replyRef: string;
        text: string;
    } | null>;
    ack(input: z.infer<typeof intakeAck>): Promise<void>;
}
export {};
