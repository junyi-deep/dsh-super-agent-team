import { type State, type Team } from '../shared/schema.ts';
export declare function planningPrompt(t: Team): string;
export declare function importPlan(s: State, t: Team, actor: string, raw: string): void;
