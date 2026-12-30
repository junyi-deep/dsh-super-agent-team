import { currentTool } from "./current-tool.js";
import { AcpHostSettlementError } from "../../runtime/session/mcp-lease.js";
/** One MCP lease's advertised directory and approval validity, separate from accepted execution. */
export class ToolDirectoryOwner {
    options;
    toolLifetimes;
    permissionFences = new WeakMap();
    permissionGeneration = new AbortController();
    promptSignal;
    promptGeneration = 0;
    constructor(options) {
        this.options = options;
        this.toolLifetimes = new Map([...options.definitions.keys()].map((name) => [name, new AbortController()]));
    }
    get prompt() {
        return this.promptSignal;
    }
    get generation() {
        return this.promptGeneration;
    }
    beginPrompt(signal) {
        const admission = this.options.readAdmission?.(this.options.agent);
        if (this.options.readAdmission !== undefined && (admission === undefined || !admission.isActive()))
            throw new AcpHostSettlementError('ACP_HOST_TOOL_NOT_DISPATCHED');
        this.promptSignal = signal;
        this.permissionGeneration.abort(new Error('ACP permission generation ended'));
        this.permissionGeneration = new AbortController();
        this.promptGeneration++;
    }
    endPrompt() {
        this.permissionGeneration.abort(new Error('ACP prompt ended'));
        this.promptSignal = undefined;
        this.promptGeneration++;
    }
    capturePrompt() {
        return {
            signal: this.promptSignal,
            generation: this.promptGeneration,
            admission: this.options.readAdmission?.(this.options.agent),
        };
    }
    isCurrent(captured) {
        return (captured.signal !== undefined &&
            !captured.signal.aborted &&
            this.promptSignal === captured.signal &&
            this.promptGeneration === captured.generation &&
            this.isLive() &&
            (this.options.readAdmission === undefined ||
                (this.options.readAdmission(this.options.agent) === captured.admission &&
                    captured.admission?.isActive() === true)));
    }
    isLive(requireActive = true) {
        if (this.options.lifetime.aborted || !this.options.isConnectionAvailable())
            return false;
        if (this.options.readAdmission === undefined)
            return true;
        const admission = this.options.readAdmission(this.options.agent);
        return admission !== undefined && (!requireActive || admission.isActive());
    }
    isDefinitionLive(definition, requireActive = true) {
        const { name } = definition;
        if (this.toolLifetimes.get(name)?.signal.aborted === true)
            return false;
        const { agent, tools, readAdmission, definitions } = this.options;
        const admission = readAdmission?.(agent);
        if (readAdmission !== undefined && (admission === undefined || (requireActive && !admission.isActive())))
            return false;
        const registered = definitions.get(name);
        return (registered === definition &&
            !this.options.isProjectGrantWithdrawn?.(name) &&
            !this.options.isRoutedToAgent?.(registered) &&
            currentTool(tools, name, agent) === registered &&
            (admission === undefined || admission.toolStep.declares(registered)));
    }
    needsRefresh() {
        for (const definition of this.options.definitions.values())
            if (!this.isDefinitionLive(definition, false))
                return true;
        return false;
    }
    revokeStaleTools() {
        for (const [name, definition] of this.options.definitions)
            if (!this.isDefinitionLive(definition, false))
                this.toolLifetimes.get(name).abort(new Error('DSH tool withdrawn'));
    }
    clearPermission(request) {
        this.permissionFences.delete(request);
    }
    capturePermission(request, prompt, target) {
        const signals = [this.options.lifetime, prompt.signal ?? AbortSignal.abort(), this.permissionGeneration.signal];
        for (const definition of target instanceof Set ? target : [target]) {
            const lifetime = this.toolLifetimes.get(definition.name);
            if (!this.isDefinitionLive(definition))
                lifetime.abort(new Error('DSH tool withdrawn'));
            signals.push(lifetime.signal);
        }
        const signal = AbortSignal.any(signals);
        this.permissionFences.set(request, { prompt, signal, target });
        return signal;
    }
    permissionSignal(request) {
        return this.permissionFences.get(request)?.signal;
    }
    validatePermission(request, identify) {
        const fence = this.permissionFences.get(request);
        if (fence === undefined || fence.signal.aborted || !this.isCurrent(fence.prompt))
            return false;
        const { target } = fence;
        if (target instanceof Set)
            return target.size > 0 && [...target].every((definition) => this.isDefinitionLive(definition));
        return identify() === target && this.isDefinitionLive(target);
    }
}
//# sourceMappingURL=tool-directory-owner.js.map