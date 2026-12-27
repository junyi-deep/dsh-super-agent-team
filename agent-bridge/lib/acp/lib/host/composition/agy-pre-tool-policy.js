import { createPreToolDenialAudit } from "../../domain/policy/events.js";
import { permissionCopy } from "../../domain/policy/permission-copy.js";
import { hostLocale } from "./host-locale.js";
/** The pre-execution hook owns its own audit. Native cards and their options are created later by the CLI. */
export function agyPreToolPolicy(ctx, dshSessionId, append) {
    const currentAgent = () => ctx.get('agents', false)?.get(dshSessionId);
    return {
        hasAgyPreToolPolicy() {
            const agent = currentAgent();
            return agent !== undefined && ctx.get('acpPermissionPolicy', false)?.hasPreToolPolicy(agent) === true;
        },
        async onAgyPreToolUse(sessionId, toolCall, signal) {
            const agent = currentAgent();
            const policy = ctx.get('acpPermissionPolicy', false);
            const unavailable = {
                decision: 'deny',
                reason: permissionCopy(hostLocale(ctx)).permissionPolicyUnavailable,
            };
            if (signal.aborted || agent?.status !== 'running')
                return unavailable;
            if (!policy?.hasPreToolPolicy(agent))
                return { decision: 'delegate' };
            const current = () => !signal.aborted && agent.status === 'running' && currentAgent() === agent;
            try {
                const decision = await policy.evaluatePreTool({
                    agent,
                    profile: 'antigravity',
                    params: { sessionId, toolCall },
                    signal,
                });
                if (!current())
                    return unavailable;
                if (decision === 'not-applicable')
                    return { decision: 'delegate' };
                if (typeof decision !== 'object')
                    return unavailable;
                const audit = createPreToolDenialAudit(sessionId, toolCall.toolCallId, decision.reason);
                if (!audit.reason)
                    return unavailable;
                await append(audit);
                return current() ? { decision: 'deny', reason: audit.reason } : unavailable;
            }
            catch {
                // A known denial is irrevocable even when its durable append fails.
                return unavailable;
            }
        },
    };
}
//# sourceMappingURL=agy-pre-tool-policy.js.map