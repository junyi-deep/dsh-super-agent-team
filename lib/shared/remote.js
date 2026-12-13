import { z } from 'zod';
import { command, result, snapshot } from './schema.js';
export const bundleName = 'dsh-super-agent-team';
export const namespace = 'superAgentTeam';
export const serviceKey = 'superAgentTeamRemote';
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
    descriptors: [method('snapshot', z.strictObject({}), snapshot), method('command', command, result)],
};
//# sourceMappingURL=remote.js.map