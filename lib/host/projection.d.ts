import type { Context } from '@deepseek-ai/cordis';
import { SessionId, type SessionEvent, type SessionHeader } from '@deepseek-ai/dsh-session';
import { type Delegation } from './delegations.ts';
export declare function transcript(parent: SessionHeader, provider: string, child: Delegation): {
    header: SessionHeader;
    events: SessionEvent[];
    label: string;
};
export declare class NativeChildren {
    private ctx;
    private signal;
    private active;
    constructor(ctx: Context, signal: AbortSignal);
    sync(sid: SessionId): Promise<void>;
    private read;
}
