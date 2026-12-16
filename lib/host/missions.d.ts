import { type Command, type Task, type State, type Team } from '../shared/schema.ts';
export type AssignmentScope = {
    key: string;
    title: string;
};
export declare function assignmentScope(events: readonly {
    type: string;
    data: unknown;
}[]): AssignmentScope | undefined;
export declare function assignmentMission(t: Team, sid: string, scope: AssignmentScope): string;
export declare function addMission(t: Team, request: string): `${string}-${string}-${string}-${string}-${string}`;
export declare function rootOf(t: Team, id?: string): {
    id: string;
    title: string;
    request: string;
    created: number;
    source?: {
        sid: string;
        key: string;
    } | undefined;
    hold?: boolean | undefined;
    holdReason?: "approval-timeout" | undefined;
    accepted?: boolean | undefined;
    archived?: boolean | undefined;
};
export declare function attach(t: Team, a: Task, mission?: string, unit?: string): void;
export declare function record(a: Task, tokens?: number): void;
export declare function downstream(steps: Task[], start: string): Set<string>;
export declare function control(s: State, t: Team, q: Command): void;
