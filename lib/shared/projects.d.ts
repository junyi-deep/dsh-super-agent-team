import { z } from 'zod';
import type { Snapshot, State, Team, Task } from './schema.ts';
declare const project: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    prefix: z.ZodString;
    description: z.ZodString;
    workspaces: z.ZodArray<z.ZodString>;
    teams: z.ZodArray<z.ZodString>;
}, z.core.$strict>;
export declare const memoryScopes: {
    bot: string;
    team: string;
    project: string;
    mission: string;
};
declare const note: z.ZodObject<{
    id: z.ZodString;
    scope: z.ZodEnum<{
        bot: "bot";
        mission: "mission";
        project: "project";
        team: "team";
    }>;
    target: z.ZodString;
    text: z.ZodString;
    updated: z.ZodNumber;
}, z.core.$strict>;
declare const prerequisite: z.ZodObject<{
    mid: z.ZodString;
    summary: z.ZodString;
}, z.core.$strict>;
export declare const projectsSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        prefix: z.ZodString;
        description: z.ZodString;
        workspaces: z.ZodArray<z.ZodString>;
        teams: z.ZodArray<z.ZodString>;
    }, z.core.$strict>>;
    notes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        scope: z.ZodEnum<{
            bot: "bot";
            mission: "mission";
            project: "project";
            team: "team";
        }>;
        target: z.ZodString;
        text: z.ZodString;
        updated: z.ZodNumber;
    }, z.core.$strict>>;
    links: z.ZodArray<z.ZodObject<{
        mid: z.ZodString;
        after: z.ZodArray<z.ZodObject<{
            mid: z.ZodString;
            summary: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type Project = z.infer<typeof project>;
export type ProjectNote = z.infer<typeof note>;
export type Prerequisite = z.infer<typeof prerequisite>;
export declare const projectAction: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
export type ProjectAction = z.infer<typeof projectAction>;
export declare function projectPrefix(s: State, t: Team): string | undefined;
export declare function dependencyUsers(s: State, mid: string): string[];
export declare function blockedBy(s: State, mid?: string): string;
export declare function waitingForOwner(root: NonNullable<Team['missions']>[number], steps: Task[]): boolean;
export declare function usageOf(s: State, tid?: string, mid?: string, since?: number, now?: number): {
    total: number;
    accepted: number;
    attempts: number;
    failed: number;
    tokens: number;
    waitingMs: number;
    averageMs: number | undefined;
};
export declare const starters: {
    review: {
        name: string;
        example: string;
        outcome: string;
        roles: string[];
    };
    release: {
        name: string;
        example: string;
        outcome: string;
        roles: string[];
    };
    research: {
        name: string;
        example: string;
        outcome: string;
        roles: string[];
    };
};
export declare function templateStatus(view: Snapshot, template: State['templates'][number], wid: string, slots: string[]): string;
export {};
