import type { Mission } from '../shared/missions.ts';
import { type State, type Team } from '../shared/schema.ts';
export declare function planningPrompt(t: Team, m?: Mission): string;
export declare function importPlan(s: State, t: Team, actor: string, raw: string, mid?: string): void;
