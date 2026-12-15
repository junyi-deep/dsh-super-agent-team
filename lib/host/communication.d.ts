import type { Catalog, Job, State, Team } from '../shared/schema.ts';
export declare function memberDirectory(s: State, c: Catalog, actor: string, teams: Team[], turn?: 'chat' | 'dispatch'): string | undefined;
export declare function incomingMessage(j: Job, jobs: Job[]): string;
