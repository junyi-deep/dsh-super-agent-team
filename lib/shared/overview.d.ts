import { z } from 'zod';
import { type Snapshot } from './schema.ts';
export declare const overview: z.ZodObject<{
    desk: z.ZodOptional<z.ZodObject<{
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
    }, z.core.$strip>>;
    timers: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        tid: z.ZodString;
        title: z.ZodString;
        at: z.ZodNumber;
        interval: z.ZodNumber;
        active: z.ZodBoolean;
    }, z.core.$strip>>>;
    sessions: z.ZodArray<z.ZodObject<{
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
    }, z.core.$strip>>;
    workspaces: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        path: z.ZodString;
    }, z.core.$strip>>;
    teams: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        wid: z.ZodString;
        leader: z.ZodString;
        members: z.ZodArray<z.ZodString>;
        at: z.ZodNumber;
        paused: z.ZodBoolean;
        done: z.ZodNumber;
        total: z.ZodNumber;
        running: z.ZodNumber;
        attention: z.ZodNumber;
        reason: z.ZodString;
    }, z.core.$strip>>;
}, z.core.$strip>;
export type Overview = z.infer<typeof overview>;
export declare function summarize({ sessions, workspaces, data }: Snapshot): Overview;
export declare function filterOverview(data: Overview, query: string): {
    sessions: {
        id: string;
        wid: string;
        title: string;
        provider: string;
        model: string;
        running: boolean;
        blank?: boolean | undefined;
        archived: boolean;
        pending: number;
        child: boolean;
    }[];
    teams: {
        id: string;
        name: string;
        wid: string;
        leader: string;
        members: string[];
        at: number;
        paused: boolean;
        done: number;
        total: number;
        running: number;
        attention: number;
        reason: string;
    }[];
    space: (wid: string) => string;
    byId: Map<string, {
        id: string;
        wid: string;
        title: string;
        provider: string;
        model: string;
        running: boolean;
        blank?: boolean | undefined;
        archived: boolean;
        pending: number;
        child: boolean;
    }>;
};
