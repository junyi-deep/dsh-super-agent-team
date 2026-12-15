var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
const service = (ctx) => ctx.get('dshAcp', false);
export function supportsNativeCommands(ctx, provider) {
    if (service(ctx)?.satNativeCommands === 1)
        return true;
    return ctx.get('satCommandSupport', false)?.attach(provider) === true;
}
export function watchStandalone(ctx) {
    ctx.inject(['dshAcp'], (scope) => {
        const acp = service(scope);
        if (!acp || acp.satNativeCommands === 1)
            return;
        const profile = scope.get('profileContext', false);
        if (!profile?.dir)
            return;
        let stopped = false;
        let support;
        scope.effect(() => () => {
            stopped = true;
            support?.dispose();
        });
        void (async () => {
            const { prepare } = await import(__rewriteRelativeImportExtension(new URL('../acp/standalone.mjs', import.meta.url).href));
            const activate = await prepare(profile.dir, acp.resolved?.registry);
            if (stopped)
                return;
            support = activate();
            scope.provide('satCommandSupport', support);
            scope.logger.info('已启用独立 ACP 的内核命令兼容支持');
        })().catch((error) => {
            support?.dispose();
            if (!stopped)
                scope.logger.warn('独立 ACP 未通过兼容检查，保留原功能。', error instanceof Error ? error.message : 'unavailable');
        });
    });
}
//# sourceMappingURL=standalone.js.map