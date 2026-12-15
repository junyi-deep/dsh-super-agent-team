import { LlmError } from '@deepseek-ai/dsh-llm';
import { SessionId } from '@deepseek-ai/dsh-session';
import { isOpenCodePeer, openCodeInlineModelFacts } from "../../agents/opencode.js";
import { acpLaunchFingerprint, acpLaunchFingerprintsCompatible } from "../../domain/session/launch-fingerprint.js";
import { ACP_SNAPSHOT_FIELD_MAX } from "../../persistence/options-snapshot.js";
import { acpCanonicalHash16, modeIntentBindingKey, } from "../../persistence/sidecar.js";
/** Observe only updates delivered to this prompt on the original ACP session.
 * A model change within a turn makes its attribution ambiguous. */
export class ManagedModelTurnObservation {
    model;
    sessionId;
    usage;
    constructor(model, sessionId) {
        this.model = model;
        this.sessionId = sessionId;
    }
    observe(notification, model) {
        if (notification.sessionId !== this.sessionId)
            return;
        if (model !== this.model)
            this.model = undefined;
        const update = notification.update;
        if (update.sessionUpdate === 'usage_update' &&
            Number.isSafeInteger(update.used) &&
            update.used >= 0 &&
            Number.isSafeInteger(update.size) &&
            update.size > 0) {
            const cost = update.cost;
            this.usage = {
                used: update.used,
                size: update.size,
                cost: cost &&
                    Number.isFinite(cost.amount) &&
                    typeof cost.currency === 'string' &&
                    cost.currency.length <= ACP_SNAPSHOT_FIELD_MAX
                    ? { amount: cost.amount, currency: cost.currency }
                    : null,
            };
        }
    }
    async commit(store, sessionId, binding, confirmedModel, outcome = 'completed') {
        if (!this.model || this.model !== confirmedModel || binding.agentSessionId !== this.sessionId)
            return;
        const key = acpCanonicalHash16(modeIntentBindingKey(binding));
        if (outcome === 'cancelled') {
            await store.recordManagedModelInterruption(SessionId(sessionId), key, this.model, binding.committedPromptOrdinal, outcome);
            return;
        }
        await store.recordManagedModelTurn(SessionId(sessionId), key, {
            model: this.model,
            ordinal: binding.committedPromptOrdinal,
            used: this.usage?.used ?? null,
            size: this.usage?.size ?? null,
            costAmount: this.usage?.cost?.amount ?? null,
            costCurrency: this.usage?.cost?.currency ?? null,
        });
    }
    async recordFailure(store, sessionId, binding) {
        if (!this.model || binding.agentSessionId !== this.sessionId)
            return;
        await store.recordManagedModelInterruption(SessionId(sessionId), acpCanonicalHash16(modeIntentBindingKey(binding)), this.model, binding.committedPromptOrdinal, 'failed');
    }
}
export async function clearManagedModelDeliveryFailure(store, sessionId, binding) {
    await store.clearManagedModelFailures(SessionId(sessionId), acpCanonicalHash16(modeIntentBindingKey(binding)), binding.committedPromptOrdinal);
}
function inlineModels(binding, profile, models) {
    const raw = profile?.env.OPENCODE_CONFIG_CONTENT;
    if (!isOpenCodePeer(binding.agent.name) || !raw || raw.length > 1_048_576)
        return undefined;
    if (!profile ||
        !acpLaunchFingerprintsCompatible(binding.launchFingerprint, acpLaunchFingerprint({
            profileId: binding.profileId,
            config: profile,
            localExecution: binding.executionHost !== 'unidentified',
        })))
        return undefined;
    return openCodeInlineModelFacts(raw, models);
}
/** A fresh connection can report its default after the original session completed or confirmed cancellation. */
export async function lastConfirmedBindingModel(store, sessionId, binding, target) {
    const id = SessionId(sessionId);
    const turns = await store.readManagedModelTurns(id, acpCanonicalHash16(modeIntentBindingKey(binding)));
    const head = binding.committedPromptOrdinal;
    const atHead = turns.filter((turn) => turn.ordinal === head || turn.cancelledOrdinal === head);
    return (head > 0 &&
        atHead.length === 1 &&
        atHead[0]?.model === target &&
        !turns.some((turn) => Math.max(turn.ordinal, turn.cancelledOrdinal ?? 0) > head || (turn.failureOrdinal ?? 0) >= head) &&
        !(await store.hasUncertainDispatch(id)));
}
export async function readManagedModelFeedback(store, sessionId, binding, profile, advertisedModelIds) {
    const turns = await store.readManagedModelTurns(SessionId(sessionId), acpCanonicalHash16(modeIntentBindingKey(binding)));
    const last = turns[0];
    const delivery = turns.some((turn) => (turn.failureOrdinal ?? 0) > (last?.ordinal ?? 0))
        ? { possiblyDelivered: true }
        : {};
    if (!last || last.ordinal === 0)
        return delivery;
    const lastSuccessfulModel = last.model;
    if (last.used === null || last.size === null)
        return { ...delivery, lastSuccessfulModel };
    const lastUsage = {
        used: last.used,
        size: last.size,
        cost: last.costAmount != null && last.costCurrency != null
            ? { amount: last.costAmount, currency: last.costCurrency }
            : null,
    };
    const choices = advertisedModelIds ?? new Set(turns.map((turn) => turn.model));
    const capacities = new Map();
    const declared = inlineModels(binding, profile, choices);
    // Corroborate a local declaration against the current Agent's observed
    // window before using it to advise on an untried model in this profile.
    if (declared?.get(lastSuccessfulModel)?.context === last.size) {
        for (const [model, info] of declared)
            if (info.context !== undefined)
                capacities.set(model, info.context);
    }
    for (const turn of turns)
        if (turn.size !== null && choices.has(turn.model))
            capacities.set(turn.model, turn.size);
    const capacityRisks = Array.from(capacities, ([model, targetSize]) => ({
        model,
        targetSize,
        lastUsed: lastUsage.used,
    })).filter(({ model, targetSize }) => model !== lastSuccessfulModel && targetSize < lastUsage.used);
    return { ...delivery, lastSuccessfulModel, lastUsage, ...(capacityRisks.length ? { capacityRisks } : {}) };
}
/** Raw occupancy can still belong to A after B has been confirmed. */
export function matchedManagedContextUsage(latest, confirmed, feedback) {
    if (!latest || !feedback.lastUsage || confirmed !== feedback.lastSuccessfulModel)
        return null;
    return feedback.lastUsage.used === latest.used && feedback.lastUsage.size === latest.size
        ? { ...latest, cost: feedback.lastUsage.cost }
        : null;
}
/** Check the actual image payload on the confirmed dispatch connection. */
export function assertManagedModelImageInput(binding, profile, model, agentSupportsImage, prompt) {
    if (!prompt.some((block) => block.type === 'image'))
        return;
    if (agentSupportsImage !== true ||
        inlineModels(binding, profile, new Set([model]))?.get(model)?.imageInput === false) {
        throw LlmError.fromFailure({
            code: 'MODEL_DOES_NOT_SUPPORT_IMAGES',
            message: 'The selected Agent model cannot receive the attached image.',
        });
    }
}
//# sourceMappingURL=managed-model-feedback.js.map