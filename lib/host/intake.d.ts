import type { BotInbox } from '../shared/intake.ts';
import type { Catalog, State, Team } from '../shared/schema.ts';
import type { Mission } from '../shared/missions.ts';
export declare const retiredInbox: Readonly<BotInbox>;
export declare function assertExternal(s: State, c: Catalog, team: Team, m: Mission): void;
export declare function publicState(s: State): State;
