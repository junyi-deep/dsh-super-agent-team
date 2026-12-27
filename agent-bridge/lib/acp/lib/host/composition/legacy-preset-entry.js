import { Service } from '@deepseek-ai/cordis';
import { Group } from '@deepseek-ai/cordis-plugin-loader';
/** Mount the original native row on demand, preserving the identity used by profile overrides. */
export default class LegacyPresetGroup extends Group {
    enabled = false;
    async update(config) {
        this.config = config;
        if (this.enabled)
            await super.update(config);
    }
    async *[Service.init]() {
        const group = this;
        yield this.ctx.inject(['dshAcpLegacyPreset'], async function* () {
            group.enabled = true;
            yield () => {
                group.enabled = false;
                group.stop();
            };
            await group.update(group.config);
        }).dispose;
    }
}
//# sourceMappingURL=legacy-preset-entry.js.map