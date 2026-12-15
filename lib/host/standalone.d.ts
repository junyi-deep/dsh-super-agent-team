import type { Context } from '@deepseek-ai/cordis';
type Support = {
    attach(provider: string): boolean;
    dispose(): void;
};
declare module '@deepseek-ai/cordis' {
    interface Context {
        satCommandSupport: Support;
    }
}
export declare function supportsNativeCommands(ctx: Context, provider: string): boolean;
export declare function watchStandalone(ctx: Context): void;
export {};
