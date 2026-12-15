import { scanAgents } from './local-agents.ts';
import { Context } from '@deepseek-ai/cordis';
import * as adapter from '#sat-acp';
export { Config } from '#sat-acp';
declare module '@deepseek-ai/cordis' {
    interface Context {
        satLocalAgents: {
            scan: () => ReturnType<typeof scanAgents>;
        };
    }
}
export declare const name = "sat-acp";
export declare const inject: string[];
export declare function apply(ctx: Context, config: Parameters<typeof adapter.apply>[1]): Promise<void>;
