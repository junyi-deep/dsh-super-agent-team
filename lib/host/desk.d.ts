import { type Team, type State, type Result, type Catalog, type Snapshot } from '../shared/schema.ts';
import type { Desk, DeskAction } from '../shared/desk.ts';
import { type Mission } from '../shared/missions.ts';
export declare function logEvent(m: Mission, kind: string, text: string): void;
export declare function normalizeDesk(s: State, previous?: State): void;
export declare function dispatchExternal(s: State, _c: Catalog, t: Team, q: {
    kind: 'create' | 'append' | 'cancel';
    text: string;
    mission?: string;
    ticketId: string;
}): {
    id: string;
    title: string;
    request: string;
    created: number;
    isolated?: {
        sid: string;
        member: string;
    }[] | undefined;
    code?: string | undefined;
    project?: string | undefined;
    acceptedAt?: number | undefined;
    waitingAt?: number | undefined;
    waitedMs?: number | undefined;
    planning?: string | undefined;
    pending?: string | undefined;
    cancelRequested?: boolean | undefined;
    external?: string | undefined;
    draft?: boolean | undefined;
    dismissed?: boolean | undefined;
    events?: {
        at: number;
        text: string;
        kind: string;
    }[] | undefined;
    source?: {
        sid: string;
        key: string;
    } | undefined;
    hold?: boolean | undefined;
    holdReason?: "approval-timeout" | undefined;
    accepted?: boolean | undefined;
    archived?: boolean | undefined;
};
export declare function runDesk(s: State, c: Catalog, q: DeskAction): Result;
export declare function addressBot(s: State, c: Catalog, sid: string, key: string, handle: string, text: string, tid?: string): Result;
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
