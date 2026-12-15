import { LlmError } from '@deepseek-ai/dsh-llm';
import { acpLaunchEnvironment } from "../../domain/session/launch-fingerprint.js";
import { windowsAgentCommand } from "../../runtime/process/windows-npm-launch.js";
import { buildAcpSpawnPlan } from "../../domain/policy/sandbox.js";
import { acpModelConfigOption, acpModelSelection, isAcpAgentManagedModel, isAcpCurrentConfigModel, } from "../../contract/model-selection.js";
import { acpSelectOption } from "../../contract/config-options.js";
import { acpRouteNames } from "../../contract/model-labels.js";
import { AcpStubAdapter, supportsNamedModelSwitch, reasoningInfoFromConfigOptions, } from "./llm-stub.js";
import { acpSelectValues } from "./session-controls.js";
export function snapshotProfile(profile) {
    return profile === undefined ? undefined : { ...profile, args: [...profile.args], env: { ...profile.env } };
}
/**
 * Build the model-directory probe with the same native launch environment as
 * a real ACP session.  The profile route is also queried directly by the
 * stock ModelPicker, so it cannot use the old `{ ...profile.env }` shortcut:
 * that shortcut asks the subprocess host to tombstone PATH and makes a CLI
 * appear healthy in Remote health while failing when its model list opens.
 */
export function createNativeProfileProbe(profileId, subprocess, config, log) {
    return new AcpStubAdapter({
        agents: () => new Map([[`acp-${profileId}`, config]]),
        subprocess,
        ...(log === undefined
            ? {}
            : {
                onProcessWarn: (provider, message) => log(message, { acpProvider: provider, operation: 'probe-process', result: 'warning' }),
            }),
        prepareProbe: async ({ config: probeConfig, argv }) => {
            const env = await acpLaunchEnvironment({ config: probeConfig });
            const prefix = await windowsAgentCommand(probeConfig.command, env, subprocess.ok ? subprocess.seam : undefined);
            const plan = buildAcpSpawnPlan({
                mode: 'danger-full-access',
                argv: [...prefix, ...argv.slice(1)],
                env,
            });
            return {
                plan,
                cleanup: () => undefined,
            };
        },
    });
}
/** Share one immutable launch generation and its probe across picker, health and preparation. */
export class ProfileModelCatalog {
    profileId;
    readConfig;
    probeFactory;
    locale;
    currentInputModalities;
    launchIdentity;
    probeGeneration;
    discoveryListeners = new Set();
    constructor(profileId, readConfig, probeFactory, locale, currentInputModalities, launchIdentity) {
        this.profileId = profileId;
        this.readConfig = readConfig;
        this.probeFactory = probeFactory;
        this.locale = locale;
        this.currentInputModalities = currentInputModalities;
        this.launchIdentity = launchIdentity;
        this.probeGeneration = this.generationOfSnapshot(snapshotProfile(readConfig()));
    }
    async listModels(provider) {
        const generation = this.currentProbeGeneration();
        if (generation === undefined)
            return [];
        // Preserve provider-local failures for the native catalog's error row.
        // An empty success hides the route and can remain cached after recovery.
        const models = await this.readModelCatalog(generation, provider);
        if (models.some((model) => isAcpCurrentConfigModel(model.id)) && this.locale()?.toLowerCase().startsWith('zh'))
            return models.map((model) => {
                if (isAcpCurrentConfigModel(model.id))
                    return { ...model, name: acpRouteNames.zh.agentCurrentConfiguration };
                return model;
            });
        return models;
    }
    /** A composer that opened before the native picker finished discovery receives that same result. */
    subscribeDiscoveryChanges(listener) {
        this.discoveryListeners.add(listener);
        return () => {
            this.discoveryListeners.delete(listener);
        };
    }
    async readModelCatalog(generation, provider) {
        const before = generation.probe.probeSnapshot?.(provider);
        try {
            return await generation.probe.listModels(provider);
        }
        finally {
            if (this.probeGeneration === generation && generation.probe.probeSnapshot?.(provider) !== before)
                for (const listener of this.discoveryListeners)
                    listener();
        }
    }
    /** The profile adapter is the single probe cache owner for both ModelPicker and health. */
    probeSnapshot(routeId) {
        return this.currentProbeGeneration()?.probe.probeSnapshot?.(routeId);
    }
    supportsNamedModelSwitch(provider) {
        const result = this.probeSnapshot(provider)?.result;
        return result?.kind === 'ok' && supportsNamedModelSwitch(result, this.readConfig());
    }
    invalidateProbe(routeId) {
        this.currentProbeGeneration()?.probe.invalidateProbe?.(routeId);
        for (const listener of this.discoveryListeners)
            listener();
    }
    async resolveModel(provider, model, signal) {
        const generation = this.currentProbeGeneration();
        if (generation === undefined)
            throw LlmError.fromFailure({
                message: `ACP profile "${this.profileId}" is no longer configured`,
                code: 'ACP_UNKNOWN_PROFILE',
            });
        return this.resolveModelForGeneration(provider, model, generation, signal);
    }
    generationOf(profile) {
        if (profile === undefined)
            return undefined;
        // The runtime key is deliberately secret-free.  Keep the immutable launch
        // config in the generation value, but only expose a canonical fingerprint
        // hash in maps/errors so credentials can never become an index or log.
        const id = this.launchIdentity(profile);
        if (this.probeGeneration?.id === id)
            return this.probeGeneration;
        const generation = this.generationOfSnapshot(profile);
        this.probeGeneration = generation;
        return generation;
    }
    /** Resolve the picker/probe catalogue against the latest saved profile.
     * Existing ACP runtimes retain their immutable generation; only catalogue
     * discovery moves to the new launch fingerprint. */
    currentProbeGeneration() {
        return this.generationOf(snapshotProfile(this.readConfig()));
    }
    generationOfSnapshot(profile) {
        if (profile === undefined)
            return undefined;
        return {
            id: this.launchIdentity(profile),
            config: profile,
            probe: this.probeFactory(profile),
        };
    }
    async resolveModelForGeneration(provider, model, generation, signal) {
        const models = await this.readModelCatalog(generation, provider);
        if (signal?.aborted)
            signal.throwIfAborted();
        const found = models.find((entry) => entry.id === model);
        // Reasoning on a managed route belongs to the selected model's live
        // session controls. A provider-wide probe describes a different session.
        const reasoning = isAcpAgentManagedModel(model)
            ? undefined
            : reasoningInfoFromConfigOptions(generation.probe.configOptionsForModel === undefined
                ? generation.probe.configOptions?.(provider)
                : generation.probe.configOptionsForModel(provider, model));
        const { inputModalities: _probeModalities, ...identity } = found ?? { provider, id: model, name: model };
        const inputModalities = this.currentInputModalities(provider, model, generation);
        return {
            ...identity,
            ...(reasoning === undefined ? {} : { reasoning }),
            ...(inputModalities === undefined ? {} : { inputModalities }),
        };
    }
}
/**
 * Align the stock DSH request with the live ACP session before the durable
 * dispatch WAL. This is intentionally a narrow session-scoped adapter seam:
 * it never changes native routes or DSH permission presets.
 */
export async function convergeConfig(runtime, options) {
    // Legacy embedding fakes without the new runtime property are not an ACP
    // session implementation. Keep their existing contract; the real runtime
    // always declares configOptions, including an explicit undefined value.
    if (!('configOptions' in runtime))
        return;
    const selection = acpModelSelection(options.model);
    // This host-only route deliberately leaves Agent-owned model configuration
    // untouched, including Agents that do not implement configuration options.
    if (selection.kind === 'current-config' && options.reasoningEffort === undefined)
        return;
    const snapshot = runtime.configOptions;
    if (snapshot === undefined)
        throw LlmError.fromFailure({
            message: 'ACP session did not advertise configuration options required by the selected model',
            code: 'ACP_CONFIG_UNSUPPORTED',
        });
    const modelOption = acpModelConfigOption(snapshot);
    // ACP option lists describe values that may be selected now. They do not
    // necessarily repeat a legacy value that an older, resumed session is
    // already using. Treat the Agent-confirmed current value as valid even
    // when it has disappeared from the selectable catalog; only a requested
    // change must still be present in `options`.
    if (selection.kind === 'declared-model' &&
        (modelOption === undefined ||
            (modelOption.currentValue !== selection.value && !acpSelectValues(modelOption).has(selection.value)))) {
        throw LlmError.fromFailure({
            message: `ACP session does not allow model "${options.model}"`,
            code: 'ACP_CONFIG_UNSUPPORTED',
        });
    }
    const previousModel = modelOption?.currentValue;
    const modelChanged = selection.kind === 'declared-model' && previousModel !== selection.value;
    const applyOption = async (option, value) => {
        if (runtime.setConfigOption === undefined)
            throw LlmError.fromFailure({
                message: 'ACP runtime cannot change its model configuration',
                code: 'ACP_CONFIG_UNSUPPORTED',
            });
        try {
            await runtime.setConfigOption(option.id, value, options.signal);
        }
        catch (error) {
            throw LlmError.fromFailure({
                ...(error instanceof LlmError ? error.failure : {}),
                message: `ACP configuration could not be applied: ${error instanceof Error ? error.message : String(error)}`,
                code: 'ACP_CONFIG_SYNC_FAILED',
            }, { cause: error });
        }
        if (runtime.configOptions?.find((entry) => entry.id === option.id)?.currentValue !== value) {
            throw LlmError.fromFailure({
                message: `ACP agent did not confirm configuration "${option.id}"`,
                code: 'ACP_CONFIG_SYNC_FAILED',
            });
        }
    };
    if (!modelChanged && options.reasoningEffort === undefined)
        return;
    if (modelChanged && selection.kind === 'declared-model')
        await applyOption(modelOption, selection.value);
    if (options.reasoningEffort === undefined)
        return;
    // A model change can change the available reasoning values. Always inspect
    // the confirmed response snapshot rather than the pre-change object.
    const confirmedSnapshot = runtime.configOptions;
    if (confirmedSnapshot === undefined)
        throw LlmError.fromFailure({
            message: 'ACP agent did not return a configuration snapshot',
            code: 'ACP_CONFIG_SYNC_FAILED',
        });
    const reasoningOption = acpSelectOption(confirmedSnapshot, 'reasoning');
    try {
        const requestedReasoning = String(options.reasoningEffort);
        if (reasoningOption === undefined ||
            (reasoningOption.currentValue !== requestedReasoning && !acpSelectValues(reasoningOption).has(requestedReasoning))) {
            throw LlmError.fromFailure({
                message: `ACP session does not allow reasoning effort "${String(options.reasoningEffort)}"`,
                code: 'ACP_CONFIG_UNSUPPORTED',
            });
        }
        if (reasoningOption.currentValue !== requestedReasoning) {
            await applyOption(reasoningOption, requestedReasoning);
        }
    }
    catch (error) {
        if (!modelChanged)
            throw error;
        // A model switch may invalidate the requested effort. Restore the
        // previous model before failing closed so a half-applied configuration
        // cannot surprise the next turn.
        try {
            const rollbackOption = acpModelConfigOption(runtime.configOptions);
            if (rollbackOption === undefined ||
                previousModel === undefined ||
                !acpSelectValues(rollbackOption).has(previousModel))
                throw new Error('previous model is no longer selectable');
            await applyOption(rollbackOption, previousModel);
        }
        catch (rollbackError) {
            throw LlmError.fromFailure({
                message: `ACP configuration failed and the previous model could not be restored; inspect the Agent session (${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)})`,
                code: 'ACP_CONFIG_SYNC_FAILED',
            }, { cause: error });
        }
        throw LlmError.fromFailure({
            ...(error instanceof LlmError ? error.failure : { code: 'ACP_CONFIG_SYNC_FAILED' }),
            message: `ACP reasoning configuration is unavailable for the selected model; the previous model was restored (${error instanceof Error ? error.message : String(error)})`,
        }, { cause: error });
    }
}
//# sourceMappingURL=profile-models.js.map