import { claudeReviewToolCall, supportsClaudeApproval } from "../../agents/review-claude.js";
import { isOpenCodeChildPermission, isOpenCodePeer } from "../../agents/opencode.js";
import { devinPermissionIdentity, isDevinMcpRequest } from "../../agents/devin.js";
import { discardPermissionResponse, rejectPermissionOnce, permissionResponseCurrent, } from "../../domain/policy/permissions.js";
import { observeReviewReply } from "./review-reply-activity.js";
/** ACP tool updates are top-level patches. Keep the detached fields that can
 * make a later id-only permission request understandable to the user. */
export function mergeToolCallSnapshot(previous, patch) {
    const next = { ...(previous ?? {}), toolCallId: patch.toolCallId };
    if (patch.kind !== undefined)
        next.kind = patch.kind;
    if (patch.status !== undefined)
        next.status = patch.status;
    // ACP explicitly treats `name: null` as unchanged. A created tool call has
    // a required title, so retain that useful title across nullable updates too.
    if (patch.title !== undefined && patch.title !== null)
        next.title = patch.title;
    if (patch.name !== undefined && patch.name !== null)
        next.name = patch.name;
    if (patch.content !== undefined)
        next.content = patch.content;
    if (patch.locations !== undefined)
        next.locations = patch.locations;
    if (patch.rawInput !== undefined)
        next.rawInput = patch.rawInput;
    if (patch.rawOutput !== undefined)
        next.rawOutput = patch.rawOutput;
    if (patch._meta !== undefined)
        next._meta = patch._meta;
    return structuredClone(next);
}
function finished(call) {
    return call.status === 'completed' || call.status === 'failed';
}
export async function raceAbort(pending, signal, onAbort) {
    if (signal === undefined)
        return await pending;
    let listener;
    const aborted = new Promise((resolve) => {
        listener = () => resolve(onAbort());
        if (signal.aborted)
            listener();
        else
            signal.addEventListener('abort', listener, { once: true });
    });
    try {
        return await Promise.race([pending, aborted]);
    }
    finally {
        if (listener !== undefined)
            signal.removeEventListener('abort', listener);
    }
}
/** Resolve one request against its live prompt, including revocation after an asynchronous human or AI answer. */
export async function resolvePromptPermission(params, scope) {
    const { snapshots, reviewedOperations } = scope;
    const id = params.toolCall.toolCallId;
    if (!snapshots)
        return { outcome: { outcome: 'cancelled' } };
    const previous = snapshots.get(id) ?? { toolCallId: id };
    // The lifetime of the requested operation applies equally to human, policy
    // and AI answers. A subsequent request for the same call replaces this one.
    reviewedOperations.get(previous)?.controller.abort();
    if (finished(previous) || finished(params.toolCall))
        return { outcome: { outcome: 'cancelled' } };
    const call = mergeToolCallSnapshot(previous, params.toolCall);
    const controller = new AbortController();
    snapshots.set(id, previous);
    reviewedOperations.set(previous, { call, controller });
    const signal = scope.signal ? AbortSignal.any([scope.signal, controller.signal]) : controller.signal;
    try {
        return await decidePermission(params, scope, call, signal);
    }
    finally {
        const latest = snapshots.get(id);
        if (latest && reviewedOperations.get(latest)?.call === call)
            reviewedOperations.delete(latest);
    }
}
async function decidePermission(params, scope, toolCall, signal) {
    const { snapshots, review, handler } = scope;
    const cancelled = () => ({ outcome: { outcome: 'cancelled' } });
    const hasDirectInput = params.toolCall.rawInput !== undefined;
    const hasDirectTitle = params.toolCall.title != null;
    const directKind = params.toolCall.kind;
    const request = { ...params, toolCall };
    const input = review?.reviewInput?.();
    // Capture before the first await. A later snapshot cannot supply missing consent or arguments.
    // A subagent can ask before its child session is attached. These callbacks
    // look like root calls. Keep that prompt manual after any delegation.
    const claudeOperation = input && supportsClaudeApproval(scope.agent(), snapshots?.values())
        ? claudeReviewToolCall(params, snapshots?.get(params.toolCall.toolCallId))
        : undefined;
    const receipt = review?.onReviewReply && input ? observeReviewReply(review.onReviewReply) : undefined;
    const lease = scope.lease();
    const currentPeerIdentity = () => {
        const previous = snapshots?.get(params.toolCall.toolCallId);
        return devinPermissionIdentity(scope.agent(), previous, params.toolCall);
    };
    const inspectPromise = Promise.resolve(lease?.inspectPermission?.(request, currentPeerIdentity()));
    const targetSignal = lease?.permissionSignal?.(request);
    const inspectionSignal = targetSignal ? AbortSignal.any([signal, targetSignal]) : signal;
    const inspected = await raceAbort(inspectPromise, inspectionSignal, () => undefined);
    if (inspectionSignal.aborted)
        return cancelled();
    // A prior update may supply display context, but cannot complete a lazy
    // dispatcher's mandatory title and arguments for an automatic decision.
    const lazyDispatch = inspected?.identitySource === 'antigravity-deferred-input';
    const verifiedToolName = inspected?.reason === 'approval-required' &&
        targetSignal !== undefined &&
        (!lazyDispatch || (hasDirectInput && hasDirectTitle))
        ? inspected.verifiedToolName
        : undefined;
    // A prior streaming snapshot or a normalized presentation can be incomplete.
    // Only the current permission request can establish a syntax failure.
    const patchKind = request.toolCall.kind;
    // Antigravity labels the lazy dispatcher itself as execute. Only a verified
    // wrapper can carry an edit under that kind. A direct shell call cannot.
    const patchInput = hasDirectInput &&
        (patchKind == null || patchKind === 'edit' || patchKind === 'other' || (lazyDispatch && directKind === 'execute'));
    const patch = verifiedToolName === 'apply_patch' && patchInput ? lease?.inspectPatch?.(request.toolCall) : undefined;
    const patchDenial = patch?.denial;
    const worktreeDenial = verifiedToolName !== undefined && lease === scope.lease()
        ? scope.worktreeRefusal?.(verifiedToolName, request.toolCall)
        : undefined;
    const reason = patchDenial ? 'invalid-patch' : worktreeDenial ? 'worktree-unsupported' : undefined;
    if (scope.onPermissionCheck !== undefined) {
        // Audit stores only the bounded decision facts, never capability names or addresses.
        try {
            await scope.onPermissionCheck(reason ? { ...inspected, reason } : (inspected ?? { reason: 'bridge-unavailable' }), request);
        }
        catch {
            return cancelled();
        }
    }
    // A matching DSH title alone does not establish identity, but it
    // is ambiguous ownership and must retain the bridge's revocation fence.
    const ownedByBridge = targetSignal !== undefined ||
        inspected?.reason !== 'identity-unmatched' ||
        inspected.titleMatchesCurrentTool === true;
    const decisionRevoked = () => (targetSignal !== undefined || inspected?.reason === 'approval-required') &&
        lease?.validatePermissionDecision?.(request, currentPeerIdentity()) === false;
    if (inspectionSignal.aborted ||
        inspected?.reason === 'inactive-connection' ||
        inspected?.reason === 'inactive-prompt' ||
        (ownedByBridge && (lease !== scope.lease() || lease?.signal.aborted)) ||
        decisionRevoked())
        return cancelled();
    // Reuse the checked identity and revocation decision recorded in the audit.
    if (inspected?.reason === 'invalid-tool-name')
        return inspected.response ?? cancelled();
    const refusal = patchDenial ?? worktreeDenial;
    if (refusal) {
        if (!refusal.isCurrentOwner())
            return cancelled();
        scope.rememberFeedback(refusal);
        worktreeDenial?.notify();
        return rejectPermissionOnce(request);
    }
    // A title can fence revocation, never establish permission identity. Keep
    // ambiguous evidence intact for human inspection and policy denials.
    const ambiguous = inspected?.ambiguous === true ||
        (verifiedToolName === undefined &&
            (targetSignal !== undefined ||
                inspected?.titleMatchesCurrentTool === true ||
                inspected?.reason === 'approval-required')) ||
        (verifiedToolName === 'apply_patch' && (!patchInput || patch?.ambiguous === true));
    // A verified patch can have an accurate file summary and still require a person.
    const humanOnly = ambiguous || patch?.humanReviewOnly === true;
    // Audit, policy and human disclosure share the same complete input. The
    // compact file list is a separate Host-only hint, never a tool argument.
    const normalized = ambiguous
        ? request.toolCall
        : verifiedToolName === 'apply_patch'
            ? {
                ...request.toolCall,
                name: 'apply_patch',
                title: 'apply_patch',
                kind: 'edit',
                rawInput: patch?.arguments ?? request.toolCall.rawInput,
            }
            : (lease?.presentTool?.(request.toolCall) ?? request.toolCall);
    // Native Agent permissions outlive an unrelated MCP bridge. A permission
    // for this bridge instead remains revocable while the user is answering;
    // a late answer cannot authorize a retired capability.
    const approvalSignal = ownedByBridge && lease !== undefined ? AbortSignal.any([inspectionSignal, lease.signal]) : inspectionSignal;
    const sessionModel = input?.model?.();
    const intent = input?.capture?.();
    let denial;
    const pending = handler({ ...request, toolCall: normalized }, approvalSignal, (feedback) => {
        denial = feedback;
    }, input && {
        ...(receipt && { onRecorded: receipt.recorded }),
        task: intent?.task ?? input.task,
        ...(intent && { intentCurrent: intent.current }),
        sessionModel,
        verifiedActorCwd: scope.verifiedCwd(),
        ...(claudeOperation && { claudeOperation }),
        agent: scope.agent(),
        toolCall: request.toolCall,
        current: () => {
            if (!scope.isCurrent(input))
                return false;
            if (isOpenCodePeer(scope.agent()?.name) && sessionModel !== input.model?.())
                return false;
            return !approvalSignal.aborted;
        },
        humanOnly: scope.bridgeChild === true || humanOnly ||
            inspected?.reason === 'bridge-unavailable' ||
            isOpenCodeChildPermission(scope.agent()?.name, params._meta, params.toolCall._meta, request.toolCall._meta, snapshots?.get(request.toolCall.toolCallId)?._meta) ||
            (verifiedToolName === undefined && isDevinMcpRequest(scope.agent(), request.toolCall)),
    }, ambiguous ? undefined : verifiedToolName, humanOnly
        ? { humanReviewOnly: true, ...(!ambiguous && patch?.targets && { patchTargets: patch.targets }) }
        : patch?.targets && { patchTargets: patch.targets });
    // Recheck after the race, even when the answer resolved in the same microtask as cancellation.
    const response = await raceAbort(pending, approvalSignal, cancelled);
    if (approvalSignal.aborted ||
        (ownedByBridge && lease !== scope.lease()) ||
        decisionRevoked() ||
        !permissionResponseCurrent(response)) {
        // If cancellation won the race, the review scope still owns any outstanding audit write.
        // A selected answer that arrives after this point must also carry its withdrawal.
        if (response.outcome.outcome === 'cancelled')
            void pending.then(discardPermissionResponse).catch(() => { });
        return discardPermissionResponse(response);
    }
    if (denial !== undefined &&
        denial.isCurrentOwner() &&
        (denial.selectedOptionId === undefined ||
            (response.outcome.outcome === 'selected' && response.outcome.optionId === denial.selectedOptionId))) {
        scope.rememberFeedback(denial);
        if (denial.unattended)
            review?.onDelegationBlocked?.(denial.text);
    }
    receipt?.delivered(response);
    return response;
}
//# sourceMappingURL=prompt-permission.js.map