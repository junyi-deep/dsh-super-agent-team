import type { State, Team, Catalog } from '../shared/schema.ts';
import { type ProjectAction } from '../shared/projects.ts';
export declare function assignProject(s: State, t: Team, now?: number): void;
export declare function validateProjectGraph(s: State): void;
export declare function applyProject(s: State, input: ProjectAction, catalog: Catalog): void;
export declare function projectContext(s: State, t: Team, mid?: string, planner?: boolean): string;
