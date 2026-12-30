import { isReviewModelId, nativeReviewProvider } from "../../contract/review-source.js";
import { ApprovalReviewError } from "../../contract/approval-review.js";
import { redactSecretText } from "../../domain/policy/events.js";
import { acpCanonicalHash16 } from "../../persistence/sidecar.js";
import { waitWithin } from "../../runtime/process/timeout.js";
import { reviewNativeText } from "../approval-review/native.js";
/** Intersect the active registry with the native settings directory. Never probe an ACP route. */
function routes(ctx, only) {
    const active = new Map(ctx.llm.listProviders().map((p) => [p.id, p.name]));
    const entries = ctx.llm
        .listConfigurableProviders()
        .filter((entry) => (!only || only === entry.provider) &&
        active.has(entry.provider) &&
        !entry.error &&
        nativeReviewProvider('dsh:' + entry.provider) &&
        redactSecretText(entry.provider) === entry.provider);
    if (!entries.length)
        return [];
    const forms = ctx.get('settings', false)?.describe({ redactSecrets: true });
    return entries.map(({ provider, settingsNs, settingsPath, defaultBaseURL }) => {
        const name = active.get(provider);
        let config = forms?.find((form) => form.ns === settingsNs)?.value;
        for (const part of settingsPath) {
            config =
                config && typeof config === 'object' && Object.hasOwn(config, part)
                    ? config[part]
                    : undefined;
        }
        // Bind consent to the live route and its redacted configuration, never expose connection data.
        return {
            provider,
            profileId: 'dsh:' + provider,
            name: redactSecretText(name) === name ? name : provider,
            identity: acpCanonicalHash16([
                'native-review',
                provider,
                settingsNs,
                settingsPath,
                defaultBaseURL ?? null,
                config ?? null,
            ]),
        };
    });
}
export async function nativeReviewCatalogs(ctx) {
    const catalogs = await Promise.all(routes(ctx).map(async ({ provider, ...entry }) => {
        try {
            const available = await waitWithin(ctx.llm.listModels(provider), 2500);
            const models = available
                ?.filter((m) => isReviewModelId(m.id) &&
                redactSecretText(m.id) === m.id &&
                (!m.inputModalities || m.inputModalities.includes('text')))
                .map(({ id, name }) => ({ id, name: redactSecretText(name) === name ? name : id }));
            return models?.length ? [{ ...entry, models }] : [];
        }
        catch {
            return [];
        }
    }));
    return catalogs.flat();
}
export function bindNativeReview(ctx, selection) {
    const provider = nativeReviewProvider(selection.profileId);
    if (!provider)
        return;
    const current = () => {
        try {
            return routes(ctx, provider).some((route) => route.identity === selection.identity);
        }
        catch {
            return false;
        }
    };
    return {
        current,
        review: async (request) => {
            if (request.model !== selection.model)
                throw new ApprovalReviewError('model-unavailable');
            // DSH keeps prepared adapters alive across replacement. A new registration
            // may reuse the exact same provider id and redacted settings.
            const invalid = new AbortController();
            const revoke = () => invalid.abort(new ApprovalReviewError('model-unavailable'));
            const offAdapters = ctx.on('llm/adapters-updated', revoke);
            const offModels = ctx.on('llm/models-updated', (changed) => {
                if (changed === provider)
                    revoke();
            });
            try {
                const signal = AbortSignal.any([request.signal, invalid.signal]);
                return await reviewNativeText(ctx.llm, provider, { ...request, signal }, current);
            }
            finally {
                offModels();
                offAdapters();
            }
        },
    };
}
//# sourceMappingURL=native-review.js.map