import { z } from 'zod';
export declare const engines: readonly ['dsh', 'claude', 'codex', 'opencode', 'pi'];
export declare const names: {
    dsh: string;
    claude: string;
    codex: string;
    opencode: string;
    pi: string;
};
export type Engine = (typeof engines)[number];
export declare const modes: readonly ['manual', 'plan', 'auto'];
export declare const levels: readonly ['read', 'chat', 'work', 'manage'];
export declare const reviews: readonly ['self', 'human', 'agent', 'check'];
export declare const phases: readonly ['blocked', 'ready', 'running', 'waiting', 'review', 'done', 'failed', 'cancelled', 'unknown'];
declare const limits: z.ZodObject<{
    parallel: z.ZodInt;
    depth: z.ZodInt;
    retries: z.ZodInt;
    hops: z.ZodInt;
    minutes: z.ZodInt;
    tokens: z.ZodInt;
    members: z.ZodInt;
}, z.core.$strip>;
export type Limits = z.infer<typeof limits>;
export declare const defaults: Limits;
export declare const state: z.ZodObject<{
    revision: z.ZodInt;
    teams: z.ZodArray<z.ZodObject<{
        memberProvider: z.ZodOptional<z.ZodString>;
        chatAt: z.ZodOptional<z.ZodNumber>;
        id: z.ZodString;
        wid: z.ZodString;
        name: z.ZodString;
        goal: z.ZodString;
        mode: z.ZodEnum<{
            auto: "auto";
            manual: "manual";
            plan: "plan";
        }>;
        leader: z.ZodString;
        members: z.ZodArray<z.ZodObject<{
            role: z.ZodString;
            instructions: z.ZodString;
            level: z.ZodEnum<{
                chat: "chat";
                manage: "manage";
                read: "read";
                work: "work";
            }>;
            provider: z.ZodString;
            model: z.ZodString;
            sid: z.ZodString;
            wid: z.ZodString;
            depth: z.ZodInt;
        }, z.core.$strip>>;
        tasks: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            title: z.ZodString;
            sid: z.ZodUnion<readonly [z.ZodString, z.ZodLiteral<"">]>;
            vacancy: z.ZodOptional<z.ZodObject<{
                role: z.ZodString;
                engine: z.ZodEnum<{
                    claude: "claude";
                    codex: "codex";
                    dsh: "dsh";
                    opencode: "opencode";
                    pi: "pi";
                }>;
            }, z.core.$strip>>;
            description: z.ZodString;
            deps: z.ZodArray<z.ZodString>;
            priority: z.ZodInt;
            files: z.ZodArray<z.ZodString>;
            review: z.ZodEnum<{
                agent: "agent";
                check: "check";
                human: "human";
                self: "self";
            }>;
            reviewer: z.ZodString;
            phase: z.ZodEnum<{
                blocked: "blocked";
                cancelled: "cancelled";
                done: "done";
                failed: "failed";
                ready: "ready";
                review: "review";
                running: "running";
                unknown: "unknown";
                waiting: "waiting";
            }>;
            result: z.ZodString;
            note: z.ZodString;
            created: z.ZodNumber;
            started: z.ZodNumber;
            attempt: z.ZodInt;
            hop: z.ZodOptional<z.ZodInt>;
            approved: z.ZodBoolean;
            proof: z.ZodString;
            expect: z.ZodString;
            run: z.ZodString;
        }, z.core.$strip>>;
        paused: z.ZodBoolean;
        limits: z.ZodObject<{
            parallel: z.ZodInt;
            depth: z.ZodInt;
            retries: z.ZodInt;
            hops: z.ZodInt;
            minutes: z.ZodInt;
            tokens: z.ZodInt;
            members: z.ZodInt;
        }, z.core.$strip>;
        used: z.ZodNumber;
        messages: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            at: z.ZodNumber;
            from: z.ZodString;
            to: z.ZodString;
            text: z.ZodString;
            task: z.ZodString;
            hop: z.ZodInt;
        }, z.core.$strip>>;
        waits: z.ZodArray<z.ZodObject<{
            sid: z.ZodString;
            ids: z.ZodArray<z.ZodString>;
            hop: z.ZodOptional<z.ZodInt>;
            any: z.ZodBoolean;
            until: z.ZodNumber;
        }, z.core.$strip>>;
    }, z.core.$strip>>;
    limits: z.ZodObject<{
        parallel: z.ZodInt;
        depth: z.ZodInt;
        retries: z.ZodInt;
        hops: z.ZodInt;
        minutes: z.ZodInt;
        tokens: z.ZodInt;
        members: z.ZodInt;
    }, z.core.$strip>;
    jobs: z.ZodArray<z.ZodObject<{
        plan: z.ZodOptional<z.ZodBoolean>;
        id: z.ZodString;
        tid: z.ZodString;
        sid: z.ZodString;
        from: z.ZodString;
        task: z.ZodString;
        body: z.ZodString;
        hop: z.ZodInt;
        at: z.ZodNumber;
        phase: z.ZodEnum<{
            cancelled: "cancelled";
            queued: "queued";
            received: "received";
            sent: "sent";
            unknown: "unknown";
        }>;
        run: z.ZodString;
    }, z.core.$strip>>;
    templates: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        roles: z.ZodArray<z.ZodObject<{
            role: z.ZodString;
            instructions: z.ZodString;
            level: z.ZodEnum<{
                chat: "chat";
                manage: "manage";
                read: "read";
                work: "work";
            }>;
            provider: z.ZodString;
            model: z.ZodString;
        }, z.core.$strip>>;
        leader: z.ZodInt;
    }, z.core.$strip>>;
    paused: z.ZodArray<z.ZodString>;
}, z.core.$strip>;
export type State = z.infer<typeof state>;
export type Team = State['teams'][number];
export type Member = Team['members'][number];
export type Task = Team['tasks'][number];
export type Job = State['jobs'][number];
export declare const fresh: () => State;
export declare const session: z.ZodObject<{
    id: z.ZodString;
    wid: z.ZodString;
    title: z.ZodString;
    provider: z.ZodString;
    model: z.ZodString;
    running: z.ZodBoolean;
    archived: z.ZodBoolean;
    pending: z.ZodNumber;
    child: z.ZodBoolean;
}, z.core.$strip>;
export type Row = z.infer<typeof session>;
export declare const workspace: z.ZodObject<{
    id: z.ZodString;
    title: z.ZodString;
    path: z.ZodString;
}, z.core.$strip>;
export type Workspace = z.infer<typeof workspace>;
export declare const catalog: z.ZodObject<{
    sessions: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        wid: z.ZodString;
        title: z.ZodString;
        provider: z.ZodString;
        model: z.ZodString;
        running: z.ZodBoolean;
        archived: z.ZodBoolean;
        pending: z.ZodNumber;
        child: z.ZodBoolean;
    }, z.core.$strip>>;
    workspaces: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        path: z.ZodString;
    }, z.core.$strip>>;
    providers: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type Catalog = z.infer<typeof catalog>;
export declare const actions: readonly ['propose', 'children', 'plan', 'team', 'rename', 'disband', 'leader', 'member', 'remove', 'mode', 'memberProvider', 'limits', 'pause', 'stop', 'queue', 'template', 'forget', 'task', 'assign', 'approve', 'reject', 'retry', 'interrupt', 'priority', 'report', 'message', 'wait', 'spawn', 'handoff', 'list', 'models', 'preview'];
export declare const command: z.ZodObject<{
    action: z.ZodEnum<{
        approve: "approve";
        assign: "assign";
        children: "children";
        disband: "disband";
        forget: "forget";
        handoff: "handoff";
        interrupt: "interrupt";
        leader: "leader";
        limits: "limits";
        list: "list";
        member: "member";
        memberProvider: "memberProvider";
        message: "message";
        mode: "mode";
        models: "models";
        pause: "pause";
        plan: "plan";
        preview: "preview";
        priority: "priority";
        propose: "propose";
        queue: "queue";
        reject: "reject";
        remove: "remove";
        rename: "rename";
        report: "report";
        retry: "retry";
        spawn: "spawn";
        stop: "stop";
        task: "task";
        team: "team";
        template: "template";
        wait: "wait";
    }>;
    revision: z.ZodOptional<z.ZodInt>;
    team: z.ZodOptional<z.ZodString>;
    workspace: z.ZodOptional<z.ZodString>;
    sid: z.ZodOptional<z.ZodString>;
    task: z.ZodOptional<z.ZodString>;
    title: z.ZodOptional<z.ZodString>;
    text: z.ZodOptional<z.ZodString>;
    role: z.ZodOptional<z.ZodString>;
    instructions: z.ZodOptional<z.ZodString>;
    level: z.ZodOptional<z.ZodEnum<{
        chat: "chat";
        manage: "manage";
        read: "read";
        work: "work";
    }>>;
    mode: z.ZodOptional<z.ZodEnum<{
        auto: "auto";
        manual: "manual";
        plan: "plan";
    }>>;
    priority: z.ZodOptional<z.ZodInt>;
    files: z.ZodOptional<z.ZodArray<z.ZodString>>;
    deps: z.ZodOptional<z.ZodArray<z.ZodString>>;
    review: z.ZodOptional<z.ZodEnum<{
        agent: "agent";
        check: "check";
        human: "human";
        self: "self";
    }>>;
    reviewer: z.ZodOptional<z.ZodString>;
    provider: z.ZodOptional<z.ZodString>;
    model: z.ZodOptional<z.ZodString>;
    limits: z.ZodOptional<z.ZodObject<{
        parallel: z.ZodInt;
        depth: z.ZodInt;
        retries: z.ZodInt;
        hops: z.ZodInt;
        minutes: z.ZodInt;
        tokens: z.ZodInt;
        members: z.ZodInt;
    }, z.core.$strip>>;
    template: z.ZodOptional<z.ZodString>;
    flag: z.ZodOptional<z.ZodBoolean>;
    minutes: z.ZodOptional<z.ZodInt>;
    proof: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export type Command = z.infer<typeof command>;
declare const child: z.ZodObject<{
    id: z.ZodString;
    parent: z.ZodString;
    depth: z.ZodInt;
    mode: z.ZodString;
    label: z.ZodString;
    activity: z.ZodString;
}, z.core.$strip>;
export type Child = z.infer<typeof child>;
export declare const result: z.ZodObject<{
    ok: z.ZodBoolean;
    note: z.ZodString;
    id: z.ZodOptional<z.ZodString>;
    models: z.ZodOptional<z.ZodArray<z.ZodString>>;
    children: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        parent: z.ZodString;
        depth: z.ZodInt;
        mode: z.ZodString;
        label: z.ZodString;
        activity: z.ZodString;
    }, z.core.$strip>>>;
}, z.core.$strip>;
export type Result = z.infer<typeof result>;
export declare const snapshot: z.ZodObject<{
    sessions: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        wid: z.ZodString;
        title: z.ZodString;
        provider: z.ZodString;
        model: z.ZodString;
        running: z.ZodBoolean;
        archived: z.ZodBoolean;
        pending: z.ZodNumber;
        child: z.ZodBoolean;
    }, z.core.$strip>>;
    workspaces: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        path: z.ZodString;
    }, z.core.$strip>>;
    providers: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, z.core.$strip>>;
    data: z.ZodObject<{
        revision: z.ZodInt;
        teams: z.ZodArray<z.ZodObject<{
            memberProvider: z.ZodOptional<z.ZodString>;
            chatAt: z.ZodOptional<z.ZodNumber>;
            id: z.ZodString;
            wid: z.ZodString;
            name: z.ZodString;
            goal: z.ZodString;
            mode: z.ZodEnum<{
                auto: "auto";
                manual: "manual";
                plan: "plan";
            }>;
            leader: z.ZodString;
            members: z.ZodArray<z.ZodObject<{
                role: z.ZodString;
                instructions: z.ZodString;
                level: z.ZodEnum<{
                    chat: "chat";
                    manage: "manage";
                    read: "read";
                    work: "work";
                }>;
                provider: z.ZodString;
                model: z.ZodString;
                sid: z.ZodString;
                wid: z.ZodString;
                depth: z.ZodInt;
            }, z.core.$strip>>;
            tasks: z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                title: z.ZodString;
                sid: z.ZodUnion<readonly [z.ZodString, z.ZodLiteral<"">]>;
                vacancy: z.ZodOptional<z.ZodObject<{
                    role: z.ZodString;
                    engine: z.ZodEnum<{
                        claude: "claude";
                        codex: "codex";
                        dsh: "dsh";
                        opencode: "opencode";
                        pi: "pi";
                    }>;
                }, z.core.$strip>>;
                description: z.ZodString;
                deps: z.ZodArray<z.ZodString>;
                priority: z.ZodInt;
                files: z.ZodArray<z.ZodString>;
                review: z.ZodEnum<{
                    agent: "agent";
                    check: "check";
                    human: "human";
                    self: "self";
                }>;
                reviewer: z.ZodString;
                phase: z.ZodEnum<{
                    blocked: "blocked";
                    cancelled: "cancelled";
                    done: "done";
                    failed: "failed";
                    ready: "ready";
                    review: "review";
                    running: "running";
                    unknown: "unknown";
                    waiting: "waiting";
                }>;
                result: z.ZodString;
                note: z.ZodString;
                created: z.ZodNumber;
                started: z.ZodNumber;
                attempt: z.ZodInt;
                hop: z.ZodOptional<z.ZodInt>;
                approved: z.ZodBoolean;
                proof: z.ZodString;
                expect: z.ZodString;
                run: z.ZodString;
            }, z.core.$strip>>;
            paused: z.ZodBoolean;
            limits: z.ZodObject<{
                parallel: z.ZodInt;
                depth: z.ZodInt;
                retries: z.ZodInt;
                hops: z.ZodInt;
                minutes: z.ZodInt;
                tokens: z.ZodInt;
                members: z.ZodInt;
            }, z.core.$strip>;
            used: z.ZodNumber;
            messages: z.ZodArray<z.ZodObject<{
                id: z.ZodString;
                at: z.ZodNumber;
                from: z.ZodString;
                to: z.ZodString;
                text: z.ZodString;
                task: z.ZodString;
                hop: z.ZodInt;
            }, z.core.$strip>>;
            waits: z.ZodArray<z.ZodObject<{
                sid: z.ZodString;
                ids: z.ZodArray<z.ZodString>;
                hop: z.ZodOptional<z.ZodInt>;
                any: z.ZodBoolean;
                until: z.ZodNumber;
            }, z.core.$strip>>;
        }, z.core.$strip>>;
        limits: z.ZodObject<{
            parallel: z.ZodInt;
            depth: z.ZodInt;
            retries: z.ZodInt;
            hops: z.ZodInt;
            minutes: z.ZodInt;
            tokens: z.ZodInt;
            members: z.ZodInt;
        }, z.core.$strip>;
        jobs: z.ZodArray<z.ZodObject<{
            plan: z.ZodOptional<z.ZodBoolean>;
            id: z.ZodString;
            tid: z.ZodString;
            sid: z.ZodString;
            from: z.ZodString;
            task: z.ZodString;
            body: z.ZodString;
            hop: z.ZodInt;
            at: z.ZodNumber;
            phase: z.ZodEnum<{
                cancelled: "cancelled";
                queued: "queued";
                received: "received";
                sent: "sent";
                unknown: "unknown";
            }>;
            run: z.ZodString;
        }, z.core.$strip>>;
        templates: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            roles: z.ZodArray<z.ZodObject<{
                role: z.ZodString;
                instructions: z.ZodString;
                level: z.ZodEnum<{
                    chat: "chat";
                    manage: "manage";
                    read: "read";
                    work: "work";
                }>;
                provider: z.ZodString;
                model: z.ZodString;
            }, z.core.$strip>>;
            leader: z.ZodInt;
        }, z.core.$strip>>;
        paused: z.ZodArray<z.ZodString>;
    }, z.core.$strip>;
}, z.core.$strip>;
export type Snapshot = z.infer<typeof snapshot>;
export declare function engine(provider: string): Engine;
export {};
