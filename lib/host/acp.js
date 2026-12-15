import { scanAgents } from './local-agents.js';
import { launchAgent, seedAgents } from './acp-defaults.js';
import { Context } from '@deepseek-ai/cordis';
import * as adapter from '@zaimokuza/dsh-acp-adapter';
import { TYPERT } from '@zaimokuza/dsh-acp-adapter/typert';
export { Config } from '@zaimokuza/dsh-acp-adapter';
export const name = 'sat-acp';
export const inject = [...adapter.inject, 'typert'];
export async function apply(ctx, config) {
    ctx.provide('satLocalAgents', { scan: () => scanAgents(config.agents.get()) });
    ctx.effect(() => ctx.typert.register(TYPERT));
    await adapter.apply(ctx, {
        ...config,
        agents: {
            get: () => Object.fromEntries(Object.entries(config.agents.get()).map(([id, agent]) => [id, launchAgent(agent)])),
        },
    });
    const entry = ctx.fiber.entry;
    if (!entry || Object.hasOwn(entry.options.config ?? {}, 'agents'))
        return;
    ctx.inject(['configEditor'], (scope) => {
        let active = true;
        scope.effect(() => () => {
            active = false;
        });
        // Loader must finish boot before an edit can reconcile the same entry.
        void scope[Context.root].loader
            .await()
            .then(async () => {
            if (active)
                await scope.configEditor.edit(entry, seedAgents);
        })
            .catch(() => {
            if (active)
                scope.logger.warn('无法初始化外部内核。请检查 DSH 配置是否可写。');
        });
    });
}
//# sourceMappingURL=acp.js.map