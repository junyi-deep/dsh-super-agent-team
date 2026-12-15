import type { Context } from '@deepseek-ai/cordis';
import { type WorkflowRequest, type WorkflowResult } from '../shared/workflow.ts';
import type { State, Catalog } from '../shared/schema.ts';
import type { Engine } from './engine.ts';
export declare function quotaUntil(error: {
    code: string;
    status?: number;
    providerRetryAfterMs?: number;
}, at: number): number | undefined;
export declare function pauseQuota(s: State, sid: string, until?: number, now?: number): void;
export declare function workflowDue(s: State, now?: number): boolean;
export declare function tickWorkflows(s: State, c: Catalog, now?: number): void;
type BoardRequest = Extract<WorkflowRequest, {
    revision: number;
} | {
    action: 'signal';
}>;
export declare function changeWorkflow(s: State, c: Catalog, q: BoardRequest, now?: number): WorkflowResult;
export declare function runWorkflow(ctx: Context, engine: Engine, request: WorkflowRequest): Promise<WorkflowResult>;
export {};
