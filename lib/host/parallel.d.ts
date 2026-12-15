import type { Context } from '@deepseek-ai/cordis';
import { type ParallelRequest, type ParallelResult } from '../shared/parallel.ts';
import type { Host } from './runtime.ts';
export declare class Parallel {
    private ctx;
    private host;
    private signal;
    private root;
    private db?;
    private tail;
    private handles;
    constructor(ctx: Context, host: Host, signal: AbortSignal, root?: string);
    private queue;
    run(input: ParallelRequest): Promise<ParallelResult>;
    private recover;
    private start;
    private source;
    private idle;
    private removal;
    private action;
}
