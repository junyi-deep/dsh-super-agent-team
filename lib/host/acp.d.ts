import { Context } from '@deepseek-ai/cordis';
import * as adapter from '@zaimokuza/dsh-acp-adapter';
export { Config } from '@zaimokuza/dsh-acp-adapter';
export declare const name = "sat-acp";
export declare const inject: string[];
export declare function apply(ctx: Context, config: Parameters<typeof adapter.apply>[1]): Promise<void>;
