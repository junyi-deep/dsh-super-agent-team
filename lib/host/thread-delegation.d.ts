import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type { NativeHost } from './runtime.ts';
export type Grant = {
    sid: string;
    provider: string;
    model: string;
    expires: number;
};
export declare function kernelTarget(ctx: Context): string | undefined;
export declare function takeGrants(sid: string, text: string, grants: Map<string, Grant>): Grant[];
export declare function redeem(ctx: Context, host: Pick<NativeHost, 'result'>, agent: Agent, input: UserMessage, grants: Map<string, Grant>, signal: AbortSignal): Promise<{
    label: string;
    message: {
        id: import("@deepseek-ai/dsh-llm").MessageId;
        source: import("@deepseek-ai/dsh-llm").MessageSource;
        role: 'user';
        content: {
            type: 'text';
            text: string;
        }[];
    };
    result: string;
} | undefined>;
