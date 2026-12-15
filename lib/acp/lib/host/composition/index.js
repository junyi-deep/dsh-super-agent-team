import { installLegacySettingsImport } from "./legacy-settings.js";
import { Config } from "./config.js";
export { Config };
import { installInstalledProfileRegistry } from "./installed-profile-registry.js";
import { warnOnHostVersionMismatch } from "./host-version.js";
import { watchSessionTool } from "../tools/optional-session-tool.js";
import { installHandoffHistory } from "../tools/handoff-history.js";
export const name = 'dsh-acp-adapter';
// Wait for the host-owned seams before creating routes. This avoids freezing a
// missing sessions/subprocess service during an early composition pass.
// Attachment storage is required because ACP image capability is only true
// when DSH can read its durable image references.  Waiting for this seam at
// composition time prevents a health probe from freezing a false
// `promptImage: unsupported` result before the host finishes booting.
export const inject = ['llm', 'sessions', 'subprocess', 'dshHomePath', 'attachments', 'sessionProjections'];
export async function apply(ctx, config) {
    warnOnHostVersionMismatch(ctx);
    ctx.inject(['settings'], (child) => {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
    });
    await installInstalledProfileRegistry(ctx, config, { installRemote: true });
    await watchSessionTool(ctx, ctx, () => config.handoffHistoryTool?.get() !== false, installHandoffHistory);
    installLegacySettingsImport(ctx);
}
export { installInstalledProfileRegistry } from "./installed-profile-registry.js";
//# sourceMappingURL=index.js.map