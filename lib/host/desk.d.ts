import { type State, type Result, type Catalog, type Snapshot } from '../shared/schema.ts';
import { type Desk, type DeskAction } from '../shared/desk.ts';
import { type Mission } from '../shared/missions.ts';
export declare function logEvent(m: Mission, kind: string, text: string): void;
export declare function normalizeDesk(s: State, previous?: State): void;
export declare function runDesk(s: State, c: Catalog, q: DeskAction): Result;
export declare function plainAddress(input: string): {
    leader: string;
    text: string;
    handle?: undefined;
} | {
    leader?: undefined;
    handle: string;
    text: string;
} | undefined;
export declare function addressBot(s: State, c: Catalog, { sid, key, handle, text, tid, leader }: Extract<DeskAction, {
    action: 'botMessage';
}>): Result;
export declare function directory({ data, sessions, ...catalog }: Snapshot): {
    id: string;
    leader: string;
    name: string;
    bio: string;
    avatar: string;
    handle: string;
    provider: string;
    reason: string;
}[];
export declare function projectDesk(snapshot: Snapshot, now?: number): Desk;
