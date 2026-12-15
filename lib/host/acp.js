import { probeQueue } from '../shared/probes.js';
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
    let active = true;
    ctx.effect(() => () => {
        active = false;
    });
    // The first profile edit is volatile. Wait for it before reading the live
    // entries. DSH and Settings share the adapter's keyed, time-limited probes.
    async function warmup() {
        if (!active)
            return;
        const local = await scanAgents(config.agents.get());
        await probeQueue(local.filter((row) => row.found), async ({ id }) => {
            const provider = 'acp-' + id;
            if (!ctx.llm.listProviders().some((item) => item.id === provider))
                return;
            await ctx.llm.listModels(provider).catch(() => undefined);
        }, () => active);
    }
    const ready = ctx[Context.root].loader.await();
    if (entry && !Object.hasOwn(entry.options.config ?? {}, 'agents')) {
        ctx.inject(['configEditor'], (scope) => {
            let editing = true;
            scope.effect(() => () => {
                editing = false;
            });
            void ready
                .then(async () => {
                if (!editing)
                    return;
                await scope.configEditor.edit(entry, seedAgents);
                await warmup();
            })
                .catch(() => {
                if (editing)
                    scope.logger.warn('无法初始化外部内核。请检查 DSH 配置是否可写。');
            });
        });
    }
    else {
        void ready.then(warmup).catch(() => {
            if (active)
                ctx.logger.warn('外部内核自动检查失败，可在设置中重新扫描。');
        });
    }
}
//# sourceMappingURL=acp.js.map