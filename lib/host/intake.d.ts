import { type IntakeAction, type BotInbox } from '../shared/intake.ts';
import type { Catalog, State, Team, Result } from '../shared/schema.ts';
import { type Mission } from '../shared/missions.ts';
import type { Engine } from './engine.ts';
type Dispatch = (s: State, c: Catalog, team: Team, input: {
    kind: 'create' | 'append' | 'cancel';
    text: string;
    mission?: string;
    ticketId: string;
}) => {
    id: string;
    code?: string;
};
export declare function assertExternal(s: State, c: Catalog, team: Team, m: Mission): void;
export declare function publicState(s: State): State;
export declare function syncIntake(s: State, now?: number): void;
export declare function manageIntake(s: State, c: Catalog, action: IntakeAction): Result;
export declare function createIntake(engine: Pick<Engine, 'workflowWrite' | 'snapshot'>, dispatch: Dispatch): BotInbox;
export {};
