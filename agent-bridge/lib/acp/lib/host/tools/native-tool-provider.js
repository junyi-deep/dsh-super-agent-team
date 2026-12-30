import { Context } from '@deepseek-ai/cordis';
import { createRequire } from 'node:module';
import { currentTool } from "./current-tool.js";
const require = createRequire(import.meta.url);
const hostPolicyPackage = '@deepseek-ai/dsh-exec-host-policy';
// Cordis publishes FiberState as a type-only const enum. Check the value
// against its declaration without importing a missing JavaScript binding.
const activeFiber = 2;
export function service(ctx, name) {
    const isolate = ctx[Context.isolate]?.[name];
    return isolate && ctx.reflect.store[isolate];
}
export function moduleOf(ctx, name) {
    // An entry can use the Host's own module graph. Its namespace identifies the
    // loaded callback even when an embedder links a different copy of this package.
    for (const entry of ctx.get('loader', false)?.entries() ?? []) {
        if (entry.options.name === name && entry.fiber?.state === activeFiber)
            return entry.moduleNamespace;
    }
    try {
        return require(name);
    }
    catch {
        return undefined;
    }
}
export function namedExport(module, key) {
    return typeof module === 'object' && module !== null ? Reflect.get(module, key) : undefined;
}
export function providerAtScope(ctx, scopeOf, packageName, scope) {
    const apply = namedExport(moduleOf(ctx, packageName), 'apply');
    if (typeof apply !== 'function')
        return undefined;
    return Array.from(ctx.registry.get(apply)?.fibers ?? []).find((fiber) => fiber.state === activeFiber &&
        scopeOf(fiber.ctx) === scope &&
        service(fiber.ctx, 'tools') === service(ctx, 'tools'));
}
export function nativeToolScopes(ctx, agent) {
    // scopeOf uses a module-local symbol. A positive match on the *real* Agent
    // proves this copy understands the Host's scope before we infer anything
    // from an apparently unscoped plugin. Missing optional peers keep MCP intact.
    const toolRequire = createRequire(require.resolve('@deepseek-ai/dsh-tools'));
    const { scopeOf, scopeChainOf } = toolRequire('@deepseek-ai/dsh-scope');
    const toolsOwner = service(ctx, 'tools');
    if (!toolsOwner?.value ||
        service(agent.ctx, 'tools') !== toolsOwner ||
        Object.getPrototypeOf(toolsOwner.value)?.constructor !==
            namedExport(moduleOf(ctx, '@deepseek-ai/dsh-tools'), 'ToolsService'))
        return;
    const root = providerAtScope(ctx, scopeOf, '@deepseek-ai/dsh-tool-registry-native');
    if (scopeOf(agent.ctx) !== agent || !root)
        return;
    return { scopeOf, scopeChainOf, root };
}
export function someToolEffect(ctx, scopes, scopeOf, predicate) {
    function inspect(fiber) {
        if (!scopes.has(scopeOf(fiber.ctx)))
            return false;
        function affected(effect) {
            return predicate(fiber, effect) || effect.children.some(affected);
        }
        return fiber.getEffects().some(affected);
    }
    if (inspect(ctx[Context.root].fiber))
        return true;
    for (const runtime of ctx.registry.values())
        for (const fiber of runtime.fibers)
            if (inspect(fiber))
                return true;
    return false;
}
function providerPath(owner, packageName) {
    const base = owner.entry?.parent.tree.ctx.baseUrl ?? import.meta.url;
    const path = createRequire(base).resolve(packageName);
    if (owner.runtime?.callback === namedExport(require(path), 'apply'))
        return path;
}
// A shell registered inside a preset may come from the Host's module graph
// without a top-level Loader fiber. The adapter's own import can then be a
// different instance. Only use this fallback for the Forge display hint.
function scopedShellProvider(ctx, scopeOf, scope, packageName) {
    if (packageName !== '@deepseek-ai/dsh-tool-bash' && packageName !== '@deepseek-ai/dsh-tool-pwsh')
        return;
    for (const runtime of ctx.registry.values()) {
        for (const fiber of runtime.fibers) {
            if (fiber.state === activeFiber &&
                fiber.entry?.options.name === packageName &&
                scopeOf(fiber.ctx) === scope &&
                service(fiber.ctx, 'tools') === service(ctx, 'tools') &&
                providerPath(fiber, packageName))
                return fiber;
        }
    }
}
// SwitchStyle adds a resolver but passes arguments unchanged, even for a remote
// target. Never invoke that resolver here. Only DSH can select a host at execution.
function isSwitchCopy(entry, host) {
    const origin = entry.origin;
    const config = host?.effectiveConfig;
    return (host &&
        config &&
        typeof config === 'object' &&
        Reflect.get(config, 'style') === 'switch' &&
        host.getEffects().some((effect) => effect.label === 'tools.setHosts()') &&
        providerPath(host, hostPolicyPackage) &&
        origin &&
        origin.origin === undefined &&
        origin.resolveHost === undefined &&
        typeof entry.resolveHost === 'function' &&
        entry.name === origin.name &&
        entry.host === origin.host &&
        entry.parameters === origin.parameters &&
        entry.execute === origin.execute);
}
/** Identify the package providing this exact entry for a preflight or display hint.
 * Never use this to grant access, substitute a local tool or change routing. */
export function nativeToolProvider(ctx, agent, definition, packageName, registers = () => true) {
    try {
        const tools = ctx.get('tools', false);
        const scopes = nativeToolScopes(ctx, agent);
        if (!scopes || !tools || currentTool(tools, definition.name, agent) !== definition)
            return;
        const { scopeOf, scopeChainOf, root } = scopes;
        const host = providerAtScope(ctx, scopeOf, hostPolicyPackage);
        if (definition.host === 'explicit')
            return;
        if (tools.getRegistration(definition.name, agent) !== (definition.origin ?? definition))
            return;
        if ((definition.origin !== undefined || definition.resolveHost !== undefined) && !isSwitchCopy(definition, host))
            return;
        // A scoped registry may shadow either global registry, even when the
        // official provider is active. Never infer ownership from origin alone.
        const chain = new Set([...scopeChainOf(agent), undefined]);
        if (someToolEffect(ctx, chain, scopeOf, (fiber, { label }) => (label === 'tools.setRoot()' && fiber !== root) || (label === 'tools.setHosts()' && fiber !== host)))
            return;
        // Standard DSH installs file tools on an enclosing preset. The entry in
        // the provider's own scope must also be the one advertised to this Agent.
        for (const scope of chain) {
            if (currentTool(tools, definition.name, scope) !== definition)
                continue;
            const owner = providerAtScope(ctx, scopeOf, packageName, scope) ??
                (scope && scopedShellProvider(ctx, scopeOf, scope, packageName));
            if (owner && registers(owner))
                return providerPath(owner, packageName);
        }
    }
    catch {
        // Missing optional peer, unloaded registration or inconclusive identity.
        return;
    }
}
//# sourceMappingURL=native-tool-provider.js.map