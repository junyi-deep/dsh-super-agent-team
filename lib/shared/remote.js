import { botDirectory, deskAction } from './desk.js';
import { threadsRequest, threadsResult } from './threads.js';
import { parallelRequest, parallelResult } from './parallel.js';
import { workflowRequest, workflowResult } from './workflow.js';
import { historyRequest, historyResult } from './history.js';
import { overview } from './overview.js';
import { z } from 'zod';
import { command, result, snapshot } from './schema.js';
export const bundleName = 'dsh-super-agent-team';
export const namespace = 'superAgentTeam';
export const serviceKey = 'superAgentTeamRemote';
export const defaultModel = z.strictObject({ provider: z.string().min(1), model: z.string().min(1) });
const localAgents = z.array(z.strictObject({ id: z.string(), cli: z.string(), found: z.boolean(), path: z.string().optional() }));
const commandPreview = z.array(z.strictObject({
    name: z.string(),
    description: z.string(),
    kind: z.enum(['command', 'skill']),
}));
const claudeUsage = z.strictObject({
    input: z.number().int().nonnegative(),
    read: z.number().int().nonnegative(),
    write: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
});
function method(name, input, output) {
    const id = bundleName + '#' + namespace + '/' + name;
    return {
        id,
        service: serviceKey,
        namespace,
        method: name,
        invocation: { kind: 'direct' },
        parameters: [
            {
                name: 'request',
                wire: 'request',
                source: 'json',
                codec: { mode: 'strict', typeSymbol: id + ':input', create: () => input },
            },
        ],
        result: { mode: 'strict', typeSymbol: id + ':output', create: () => output },
        cancellation: { parameter: 'signal' },
    };
}
export const contribution = {
    package: bundleName,
    descriptors: [
        method('bots', z.strictObject({}), botDirectory),
        method('desk', deskAction, result),
        method('threads', threadsRequest, threadsResult),
        method('parallel', parallelRequest, parallelResult),
        method('workflow', workflowRequest, workflowResult),
        method('history', historyRequest, historyResult),
        method('claudeUsage', z.strictObject({ sid: z.string().min(1).max(256) }), claudeUsage.nullable()),
        method('commandPreview', z.strictObject({
            sid: z.string().min(1).max(256),
            provider: z.string().regex(/^acp-[a-z0-9_.-]{1,80}$/i),
        }), commandPreview.nullable()),
        method('setDefault', defaultModel, result),
        method('scanAgents', z.strictObject({}), localAgents),
        method('hostVersion', z.strictObject({}), z.string()),
        method('planNotice', z.strictObject({ sid: z.string().min(1).max(256) }), result.nullable()),
        method('overview', z.strictObject({}), overview),
        method('snapshot', z.strictObject({}), snapshot),
        method('command', command, result),
    ],
};
//# sourceMappingURL=remote.js.map