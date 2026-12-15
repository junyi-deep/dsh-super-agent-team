import { z } from 'zod';
declare const definition: z.ZodObject<{
    name: z.ZodString;
    team: z.ZodString;
    trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"timer">;
        at: z.ZodInt;
        interval: z.ZodInt;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"task">;
        task: z.ZodString;
        phase: z.ZodEnum<{
            done: "done";
            failed: "failed";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"message">;
        match: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"manual">;
    }, z.core.$strict>], "kind">;
    steps: z.ZodArray<z.ZodObject<{
        sid: z.ZodString;
        text: z.ZodString;
        review: z.ZodEnum<{
            human: "human";
            self: "self";
        }>;
    }, z.core.$strict>>;
    approvalMinutes: z.ZodInt;
}, z.core.$strict>;
declare const flow: z.ZodObject<{
    name: z.ZodString;
    team: z.ZodString;
    trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
        kind: z.ZodLiteral<"timer">;
        at: z.ZodInt;
        interval: z.ZodInt;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"task">;
        task: z.ZodString;
        phase: z.ZodEnum<{
            done: "done";
            failed: "failed";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"message">;
        match: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        kind: z.ZodLiteral<"manual">;
    }, z.core.$strict>], "kind">;
    approvalMinutes: z.ZodInt;
    id: z.ZodString;
    steps: z.ZodArray<z.ZodObject<{
        sid: z.ZodString;
        text: z.ZodString;
        review: z.ZodEnum<{
            human: "human";
            self: "self";
        }>;
        wid: z.ZodString;
        provider: z.ZodString;
    }, z.core.$strict>>;
    approvalVersion: z.ZodOptional<z.ZodInt>;
    cursor: z.ZodOptional<z.ZodString>;
    sequence: z.ZodOptional<z.ZodInt>;
    paused: z.ZodBoolean;
    history: z.ZodArray<z.ZodObject<{
        mission: z.ZodString;
        at: z.ZodInt;
    }, z.core.$strict>>;
    phase: z.ZodEnum<{
        active: "active";
        armed: "armed";
        blocked: "blocked";
        done: "done";
    }>;
    note: z.ZodString;
    expired: z.ZodBoolean;
}, z.core.$strict>;
export declare const workflows: z.ZodObject<{
    groups: z.ZodArray<z.ZodObject<{
        sid: z.ZodString;
        name: z.ZodString;
    }, z.core.$strict>>;
    holds: z.ZodArray<z.ZodObject<{
        sid: z.ZodString;
        reason: z.ZodEnum<{
            quota: "quota";
            snooze: "snooze";
        }>;
        until: z.ZodInt;
    }, z.core.$strict>>;
    flows: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        team: z.ZodString;
        trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"timer">;
            at: z.ZodInt;
            interval: z.ZodInt;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"task">;
            task: z.ZodString;
            phase: z.ZodEnum<{
                done: "done";
                failed: "failed";
            }>;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"message">;
            match: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"manual">;
        }, z.core.$strict>], "kind">;
        approvalMinutes: z.ZodInt;
        id: z.ZodString;
        steps: z.ZodArray<z.ZodObject<{
            sid: z.ZodString;
            text: z.ZodString;
            review: z.ZodEnum<{
                human: "human";
                self: "self";
            }>;
            wid: z.ZodString;
            provider: z.ZodString;
        }, z.core.$strict>>;
        approvalVersion: z.ZodOptional<z.ZodInt>;
        cursor: z.ZodOptional<z.ZodString>;
        sequence: z.ZodOptional<z.ZodInt>;
        paused: z.ZodBoolean;
        history: z.ZodArray<z.ZodObject<{
            mission: z.ZodString;
            at: z.ZodInt;
        }, z.core.$strict>>;
        phase: z.ZodEnum<{
            active: "active";
            armed: "armed";
            blocked: "blocked";
            done: "done";
        }>;
        note: z.ZodString;
        expired: z.ZodBoolean;
    }, z.core.$strict>>;
}, z.core.$strict>;
export declare const emptyWorkflows: () => WorkflowState;
export declare const workflowRequest: z.ZodDiscriminatedUnion<[z.ZodObject<{
    action: z.ZodLiteral<"group">;
    revision: z.ZodInt;
    sid: z.ZodString;
    name: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"snooze">;
    revision: z.ZodInt;
    sid: z.ZodString;
    until: z.ZodInt;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"wake">;
    revision: z.ZodInt;
    sid: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"create">;
    revision: z.ZodInt;
    definition: z.ZodObject<{
        name: z.ZodString;
        team: z.ZodString;
        trigger: z.ZodDiscriminatedUnion<[z.ZodObject<{
            kind: z.ZodLiteral<"timer">;
            at: z.ZodInt;
            interval: z.ZodInt;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"task">;
            task: z.ZodString;
            phase: z.ZodEnum<{
                done: "done";
                failed: "failed";
            }>;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"message">;
            match: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            kind: z.ZodLiteral<"manual">;
        }, z.core.$strict>], "kind">;
        steps: z.ZodArray<z.ZodObject<{
            sid: z.ZodString;
            text: z.ZodString;
            review: z.ZodEnum<{
                human: "human";
                self: "self";
            }>;
        }, z.core.$strict>>;
        approvalMinutes: z.ZodInt;
    }, z.core.$strict>;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"control">;
    revision: z.ZodInt;
    id: z.ZodString;
    op: z.ZodEnum<{
        delete: "delete";
        fire: "fire";
        pause: "pause";
        resume: "resume";
    }>;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"signal">;
    id: z.ZodString;
    sequence: z.ZodInt;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"queue">;
    sid: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"edit">;
    sid: z.ZodString;
    item: z.ZodString;
    version: z.ZodString;
    text: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"steer">;
    sid: z.ZodString;
    item: z.ZodString;
    version: z.ZodString;
}, z.core.$strict>, z.ZodObject<{
    action: z.ZodLiteral<"remove">;
    sid: z.ZodString;
    item: z.ZodString;
    version: z.ZodString;
}, z.core.$strict>], "action">;
export declare const workflowResult: z.ZodObject<{
    ok: z.ZodBoolean;
    note: z.ZodString;
    id: z.ZodOptional<z.ZodString>;
    queue: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        version: z.ZodString;
        text: z.ZodString;
        editable: z.ZodBoolean;
        steerable: z.ZodBoolean;
        steering: z.ZodBoolean;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type WorkflowState = z.infer<typeof workflows>;
export type Workflow = z.infer<typeof flow>;
export type WorkflowDefinition = z.infer<typeof definition>;
export type WorkflowRequest = z.infer<typeof workflowRequest>;
export type WorkflowResult = z.infer<typeof workflowResult>;
export type QueuedItem = NonNullable<WorkflowResult['queue']>[number];
export {};
