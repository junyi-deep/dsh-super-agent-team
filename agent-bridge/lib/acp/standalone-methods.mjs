export const prompt = {
      file: "lib/runtime/session/session-runtime.js", type: 'AcpSessionRuntime', hash: '880c6816d45f331c1e249c01f6b012d73575a8ebc107044d7094f957acc77c4a',
      async bind(original, load, commandPrompt) {
        const { isOpenCodePeer } = await load("../../agents/opencode.js")
const { codexElicitationMatchesCall, codexElicitationPolicyAvailable } = await load("../../agents/codex.js")
const { codexOnceApproval } = await load("../../domain/policy/elicitation.js")
const { mergeToolCallSnapshot, raceAbort, resolvePromptPermission, } = await load("./prompt-permission.js")
const { AcpPromptForkPoints, AcpSessionForkCursors } = await load("./fork-point.js")
const { CodexForkReplay } = await load("./codex-fork-replay.js")
const { isCodexMessageForkPeer } = await load("../../agents/codex.js")
const { AcpClientConnection, supportsFork } = await load("../../protocol/v1/connection.js")
const { AgyPreToolCalls } = await load("./agy-pre-tool.js")
const { HOOK_UNAVAILABLE } = await load("../process/agy-hook-wire.js")
const { realpath } = await load("node:fs/promises")
const { randomUUID } = await load("node:crypto")
const { isDeepStrictEqual } = await load("node:util")
const { processWarningReporter } = await load("../process/warnings.js")
const { acpConfigOptionsSnapshot } = await load("../../protocol/v1/config-options.js")
const { waitWithin } = await load("../process/timeout.js")
const { AcpHostSettlementError } = await load("./mcp-lease.js")
const { AcpClientError } = await load("../../protocol/v1/errors.js")
const { startPromptTrace, watchPromptCancellation } = await load("./prompt-lifecycle.js")
const { generatedContextBlock } = await load("../text-block-boundary.js")
const { ACP_CONFIG_IDENTIFIER_MAX } = await load("../../contract/config-options.js")
        function commandBlocks(text, content, directory, NotDispatched = Error) {
  // A normal Error can leave a persisted "remote outcome unknown" guard even
  // though the local check ran before connection.prompt. Use ACP's rollback.
  const reject = (message) => {
    throw Object.assign(new NotDispatched(), { message })
  }
  const token = text.split(/\s/, 1)[0]
  const offered = directory?.commands.some(
    (c) => (c.name.startsWith('$') || c.name.startsWith('/') ? c.name : '/' + c.name) === token,
  )
  if (!offered) reject('内核未加载此命令，请检查项目权限和当前连接的命令目录。')
  const command = content.find((p) => p.type === 'text' && p.text === text)
  if (!command) reject('命令内容已变化，请重新选择。')
  return [command, ...content.filter((p) => p.type === 'image')]
}
/**
 * Minimal ACP session owner used by the provider adapter.
 *
 * This is deliberately not a DSH Agent or AgentLoop.  It owns one ACP
 * connection and one ACP session for one DSH model route, while the stock DSH
 * loop remains responsible for turns, history, cancellation and UI.
 */
/// <reference types="node" />






















const { AcpPromptNotDispatchedError } = original;
function isAborted(signal) {
    return signal?.aborted === true;
}
        return { async prompt(content, onUpdate, signal, onTeamReport, onTurnConcluded, onSuccessfulToolResult, promptOptions = {}) {
        if (this.forkReplayRead)
            await this.forkReplayRead.settled;
        if (this.launchRestore)
            throw new AcpPromptNotDispatchedError();
        if (this.promptClaimed)
            throw new Error('ACP_PROMPT_ALREADY_ACTIVE');
        // Claim synchronously before the asynchronous local feedback flush. Without
        // this ordering, two callers can both pass the initial check and dispatch
        // overlapping RPC prompts while they await the same retained feedback.
        this.promptClaimed = true;
        this.completedForkPoint = undefined;
        const promptAbort = new AbortController();
        this.promptAbort = promptAbort;
        const setupSignal = signal === undefined ? promptAbort.signal : AbortSignal.any([signal, promptAbort.signal]);
        try {
            await this.flushHostFeedback();
            if (this.hasPendingHostCalls() || this.hasUncommittedHostFeedback())
                throw new AcpHostSettlementError('ACP_HOST_GENERATION_STILL_ACTIVE');
            // A turn cancelled before dispatch has no remote outcome to reconcile.
            if (isAborted(signal))
                throw new AcpPromptNotDispatchedError(true);
            // Claim the prompt first, preventing further UI writes, then finish any
            // already admitted setting changes before sending this turn.
            await this.configWrite;
            if (setupSignal.aborted)
                throw new AcpPromptNotDispatchedError(true);
            // The Host may already have restored a binding and written its WAL.
            // Let it retire this transport and retry that exact binding instead of
            // initialize() aborting our setup and disguising non-dispatch as a crash.
            if (this.connectionNeedsRefresh())
                throw new AcpPromptNotDispatchedError();
            await this.start(setupSignal);
            const connection = this.connection;
            const sessionId = this.sessionId;
            if (connection === undefined || sessionId === undefined)
                throw new Error('ACP session is not started');
            if (isAborted(signal))
                throw new AcpPromptNotDispatchedError(true);
            if (connection.satClaudeSignedOut && !connection.satCheckedAuth) {
                const signedOut = await connection.satClaudeSignedOut(setupSignal).catch(() => {
                    throw new AcpPromptNotDispatchedError(setupSignal.aborted);
                });
                if (setupSignal.aborted || this.connection !== connection || connection.isClosed)
                    throw new AcpPromptNotDispatchedError(setupSignal.aborted);
                if (signedOut)
                    throw Object.assign(new AcpPromptNotDispatchedError(), {
                        code: 'ACP_CLAUDE_SIGN_IN_REQUIRED',
                        message: 'Claude Code 未登录，本条消息未发送。请运行 claude auth login 或配置 Claude Code 的 API，然后重新发送。',
                    });
                connection.satCheckedAuth = true;
            }
            const promptToolSnapshots = new Map();
            this.promptToolSnapshots = promptToolSnapshots;
            this.activeReview = promptOptions;
            this.promptActive = true;
            this.promptAbort = promptAbort;
            this.promptSignal = signal;
            const trace = this.options.diagnosticTrace;
            const promptOrdinal = trace?.enabled() ? ++this.promptOrdinal : undefined;
            const finishTrace = trace && promptOrdinal !== undefined
                ? startPromptTrace(trace, this.options.diagnosticDshSessionId, sessionId, this.mcpLease?.diagnosticLeaseId, promptOrdinal)
                : undefined;
            this.mcpLease?.beginPrompt(this.permissionSignal() ?? promptAbort.signal, onTeamReport, promptOrdinal, onTurnConcluded, 
            // Natural prompt completion aborts setup/permission work but must not
            // cancel an already-dispatched Host body. When ACP has no external
            // Stop signal, provide a distinct live signal until lease shutdown.
            promptOptions.hostBodySignal ?? signal ?? new AbortController().signal, onSuccessfulToolResult);
            // Do not pass the turn signal into the RPC budget layer: abandoning an
            // in-flight JSON-RPC request poisons the connection. ACP cancellation is a
            // protocol notification followed by a bounded wait for this same prompt.
            const deliver = (notification) => {
                const update = notification.update;
                // Permission snapshots retain the original wire identity; only the presentation callback is normalized.
                const presented = notification.sessionId === sessionId &&
                    (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update')
                    ? this.mcpLease?.presentTool?.(update)
                    : undefined;
                onUpdate(presented === undefined
                    ? notification
                    : { ...notification, update: { ...update, ...presented } });
            };
            let remoteTurnMayHaveStarted = false;
            const prompting = (async () => {
                const forkPoints = new AcpPromptForkPoints(this.sessionForkCursors(sessionId));
                try {
                    const context = [];
                    const instructions = this.mcpLease?.instructions ?? null;
                    const instructionsChanged = this.deliveredMcpInstructions !== instructions;
                    if (instructionsChanged)
                        context.push({
                            type: 'text',
                            text: generatedContextBlock(instructions ??
                                'Discard earlier DSH tool connection instructions. There are no current DSH connection instructions.'),
                        });
                    const candidate = this.beginModelProjection(content, promptOptions.projection);
                    const command = promptOptions.satCommand;
                    // Pi and some other clients publish after session/new resolves.
                    for (let wait = 0; command && !this.nativeCommands && wait < 40; wait++) {
                        if (setupSignal.aborted || connection.isClosed || this.connection !== connection)
                            throw new AcpPromptNotDispatchedError();
                        await new Promise(resolve => setTimeout(resolve, 25));
                    }
                    const blocks = command ? commandBlocks(command, content, this.nativeCommands, AcpPromptNotDispatchedError) : [...context, ...candidate.content];
                    const recheck = promptOptions.recheckAccess;
                    const response = await connection.prompt(sessionId, blocks, (notification) => {
                        if (notification.sessionId === sessionId)
                            forkPoints.observe(notification);
                        deliver(notification);
                    }, {
                        beforeDispatchSignal: setupSignal,
                        ...(recheck && { recheckAccess: () => raceAbort(recheck(setupSignal), setupSignal, () => undefined) }),
                        beforeDispatch: () => {
                            promptOptions.beforeDispatch?.();
                            // Host work has drained. Resolve ownership and consume the pending reasons
                            // here so a rejected local admission leaves them for the real next prompt.
                            if (setupSignal.aborted ||
                                !connection.isTransportAvailable ||
                                this.connection !== connection ||
                                this.sessionId !== sessionId)
                                throw new AcpPromptNotDispatchedError();
                            const reasons = this.policyFeedback
                                .filter((note) => note.sessionId === sessionId && note.feedback.isCurrentOwner())
                                .map((note) => ({
                                type: 'text',
                                text: generatedContextBlock(note.feedback.text),
                            }));
                            if (command && reasons.length) throw Object.assign(new AcpPromptNotDispatchedError(), { message: '请先在普通对话处理上次的权限反馈。' });
                            blocks.splice(context.length, 0, ...reasons);
                            this.clearPermissionFeedback();
                            remoteTurnMayHaveStarted = true;
                            if (instructionsChanged)
                                this.deliveredMcpInstructions = undefined;
                        },
                    });
                    if (response.stopReason === 'end_turn' && !setupSignal.aborted && this.connection === connection) {
                        if (command) this.modelProjection = undefined;
                        else candidate.confirm();
                        this.completedForkPoint = forkPoints.completed(connection.agentInfo);
                        if (!command) this.deliveredMcpInstructions = instructions;
                    }
                    else
                        this.modelProjection = undefined;
                    return response;
                }
                catch (error) {
                    this.modelProjection = undefined;
                    if (!remoteTurnMayHaveStarted && setupSignal.aborted)
                        throw new AcpPromptNotDispatchedError(true);
                    throw error;
                }
            })();
            const stopWatching = watchPromptCancellation(prompting, signal, connection, sessionId, this.cancelGraceMs, () => remoteTurnMayHaveStarted, () => this.connection === connection);
            let promptResponse;
            let promptError;
            try {
                promptResponse = await prompting;
                return promptResponse;
            }
            catch (error) {
                promptError = error;
                throw error;
            }
            finally {
                stopWatching();
                // Permission requests are scoped to this prompt, not merely to the
                // process connection. Natural completion must cancel an unresolved host
                // question just as Stop does, before another turn can begin.
                const externallyAborted = isAborted(signal);
                if (this.connection === connection &&
                    (externallyAborted ||
                        (promptResponse === undefined && remoteTurnMayHaveStarted) ||
                        promptResponse?.stopReason === 'cancelled'))
                    this.clearPermissionFeedback();
                this.mcpLease?.endPrompt({
                    ...(promptResponse === undefined ? {} : { stopReason: promptResponse.stopReason }),
                    externallyAborted,
                    remoteOutcomeKnown: promptResponse !== undefined,
                });
                this.setHostSettlementPending(promptResponse !== undefined && (this.hasPendingHostCalls() || this.hasUncommittedHostFeedback()));
                promptAbort.abort(new Error('ACP prompt lifetime ended'));
                let drainError;
                if (remoteTurnMayHaveStarted &&
                    promptResponse?.stopReason === 'cancelled' &&
                    this.options.refreshSessionAfterCancelledPrompt?.(connection.agentInfo?.name)) {
                    this.refreshBeforeRestore = true;
                    this.refreshBindingSessionId = sessionId;
                }
                if (this.mcpLease?.drainPrompt !== undefined) {
                    try {
                        await this.mcpLease.drainPrompt();
                    }
                    catch (error) {
                        drainError = error;
                    }
                }
                this.setHostSettlementPending(this.hasPendingHostCalls() || this.hasUncommittedHostFeedback());
                const feedbackCommitFailure = drainError instanceof AcpHostSettlementError &&
                    drainError.code === 'ACP_HOST_FEEDBACK_COMMIT_FAILED' &&
                    promptResponse === undefined;
                if (drainError instanceof AcpHostSettlementError &&
                    drainError.code === 'ACP_HOST_FEEDBACK_COMMIT_FAILED' &&
                    promptResponse !== undefined) {
                    drainError = new AcpHostSettlementError('ACP_HOST_FEEDBACK_COMMIT_FAILED', {
                        remoteOutcomeKnown: true,
                        remoteResponse: promptResponse,
                    });
                }
                const structuredFailureError = feedbackCommitFailure && promptError !== undefined ? promptError : (drainError ?? promptError);
                finishTrace?.(promptResponse, structuredFailureError);
                if (this.promptAbort === promptAbort) {
                    promptToolSnapshots.clear();
                    if (this.promptToolSnapshots === promptToolSnapshots)
                        this.promptToolSnapshots = undefined;
                    this.activeReview = undefined;
                    this.promptAbort = undefined;
                    this.promptSignal = undefined;
                    this.promptActive = false;
                }
                if (drainError !== undefined && !(feedbackCommitFailure && promptError !== undefined))
                    throw drainError;
            }
        }
        finally {
            promptAbort.abort(new Error('ACP prompt lifetime ended'));
            if (this.promptAbort === promptAbort)
                this.promptAbort = undefined;
            this.promptClaimed = false;
        }
    } }.prompt
      }
    }
export const executionStream = {
      file: "lib/host/composition/profile-adapter.js", type: 'AcpProfileAdapter', hash: '6d1409ae3057214c6953bfa7086b5cd16394bdcffb3b05338df8c3f9d52adc11',
      async bind(original, load, commandPrompt) {
        const { stagePlanReplay } = await load("./identified-plans.js")
const { turnActivities } = await load("./turn-activities.js")
const { ProfileStreamDispatch, assertConversationRequest, waitForBindingSettlement, SteeringFailure, abortReason, awaitWithSignal, } = await load("./profile-stream-dispatch.js")
const { ProfileModelCatalog, createNativeProfileProbe, convergeConfig, snapshotProfile, } = await load("./profile-models.js")
const { ProfileRecovery, classifyRestoreFailure, retryableRestoreReason, retryableRestoreMessage, unsentAfterRestoreFailure, } = await load("./profile-recovery.js")
const { profileBindingSettlement, terminalBindingSettlement, runtimeControlsSnapshot, directoryForkSettlementKey, } = await load("./profile-binding-settlement.js")
const { profilePermissionHandlers } = await load("./profile-permissions.js")
const { activityRawDetail } = await load("./notification-activities.js")
const { sameTransferLocation } = await load("../../contract/handoff.js")
const { hasLocalToolHost } = await load("../handoff/execution-host.js")
const { createCodeBuddyReviewRecorder } = await load("./codebuddy-review.js")
const { SessionControls, acpSelectValues } = await load("./session-controls.js")
const { default: fs } = await load("node:fs")
const { default: path } = await load("node:path")
const { RequestError } = await load("@agentclientprotocol/sdk/unstable")
const { admitEncodedImages } = await load("@deepseek-ai/dsh-attachment")
const { LlmAdapter, LlmError, ReasoningEffortId } = await load("@deepseek-ai/dsh-llm")
const { checkedReviewModels } = await load("./llm-stub.js")
const { AcpForkPreDispatchError, AcpForkHistoryUnverifiedError, AcpPromptNotDispatchedError, AcpSessionRefreshAbortedError, AcpSessionRefreshRetryError, AcpRestoreUnsupportedError, AcpSessionRuntime, } = await load("../../runtime/session/session-runtime.js")
const { acpLaunchFingerprint, acpLaunchFingerprintsCompatible, acpSessionLaunchCanContinue, requiresNativeWindowsRestore, profileLaunchIdentityHash, } = await load("../../domain/session/launch-fingerprint.js")
const { assertIdleForLaunchReplacement, launchRestoreUnavailable, } = await load("./edited-launch.js")
const { permittedContinuation, directTextDigest, startHistoryContinuation, historyControlKey, } = await load("./history-continuation.js")
const { prepareAgentLaunch } = await load("./agent-launch.js")
const { openCodeProjectToolSelection } = await load("./local-profile-file-tools.js")
const { isAgyPreToolUseCandidate } = await load("../../runtime/process/agy-pre-tool-use.js")
const { agyPreToolPolicy } = await load("./agy-pre-tool-policy.js")
const { acpProbeConfigKey, effectiveRuntimeOf, retiredAgentReason } = await load("../../contract/agent-config.js")
const { sameSwitchableAgent, sessionCompatibilityOptions, supportsAgentManagedModels, } = await load("../../agents/compatibility.js")
const { captureImDisconnect, imInputKey, isImInput, proveImContinuation } = await load("./im-continuation.js")
const { originalSessionSetup } = await load("./original-session-setup.js")
const { DispatchLedger } = await load("../../runtime/session/dispatch-ledger.js")
const { managedModelResendSource } = await load("./managed-model-resend.js")
const { managedModelUnavailable, managedModelSnapshot, verifyManagedDispatch, } = await load("./managed-model.js")
const { ManagedModelTurnObservation, assertManagedModelImageInput, clearManagedModelDeliveryFailure, lastConfirmedBindingModel, readManagedModelFeedback, } = await load("./managed-model-feedback.js")
const { firstTurnOptionsForModel, firstTurnOptionsSchema } = await load("../../domain/session/first-turn-options.js")
const { confirmFirstTurnOptions, discoveredSessionOptions, confirmSessionOptions, offersFirstTurnOption, preselectionUnavailable, updatedPreselection, withPreselection, } = await load("./first-turn-options.js")
const { captureDelegatedMode, delegatedModeUnavailable, memberModeError, hasDelegatedModePolicy, } = await load("./delegated-member-mode.js")
const { isAutoResumeMessage } = await load("../../contract/message-source.js")
const { admitCurrentStep } = await load("../../domain/session/current-step-admission.js")
const { admitAcpInput } = await load("./session-reference-guard.js")
const { AcpAdmissionError } = await load("../../domain/session/current-step-admission.js")
const { acpCanonicalHash16, hasReconnectableDispatch, modeIntentBindingKey, permitsLaunchVerification, } = await load("../../persistence/sidecar.js")
const { hostSystemPrompt } = await load("../../domain/session/host-system-prompt.js")
const { AcpPromptContentError, prepareAcpPrompt, skillRouteForTools } = await load("../../domain/session/prompt-content.js")
const { generatedContextBlock } = await load("../../runtime/text-block-boundary.js")
const { createAcpFileSystemFactory } = await load("../../runtime/client-capabilities/filesystem.js")
const { beginFileSession, localFileObservations } = await load("../tools/file-observations.js")
const { createAcpTerminalHandlers } = await load("../../runtime/client-capabilities/terminal.js")
const { HostTerminalOutcomes } = await load("./terminal-outcomes.js")
const { permissionCopy } = await load("../../domain/policy/permission-copy.js")
const { verifyOpenCodeActorOrigin } = await load("../approval-review/opencode/review-config.js")
const { approvalActor, approvalReviewAgent, supportsLocalApprovalReview, } = await load("../../contract/approval-review.js")
const { SessionReviewActivity } = await load("../approval-review/session-activity.js")
const { ApprovalReviewScope } = await load("../approval-review/scope.js")
const { approvalReviewInput } = await load("../subagent/approval-intent.js")
const { acpSelectOption, normalizeAcpConfigOptionKey } = await load("../../contract/config-options.js")
const { acpDeclaredModelRoute, acpModelConfigOption, acpModelSelection, isAcpAgentManagedModel, } = await load("../../contract/model-selection.js")
const { redactSecretText } = await load("../../contract/redaction.js")
const { hostLocale } = await load("./host-locale.js")
const { acpDirectoryForkMessage } = await load("../../contract/fork-messages.js")
const { forkReplayMatchesBinding, forkSourceHint, inheritedForkMessage } = await load("./native-fork.js")
const { AcpClientError, AcpDisconnectedError } = await load("../../protocol/v1/errors.js")
const { codeBuddyRefusalFailure, requestFailureMessage, signInFailureHint } = await load("../../protocol/v1/request-error.js")
const { isCodeBuddyConnection } = await load("../../agents/codebuddy.js")
const { antigravityVerificationNotice } = await load("../../agents/antigravity.js")
const { codexUsageRetryClock } = await load("../../agents/codex.js")
const { AcpHostContinuity, ensureHostContinuity } = await load("./host-continuity.js")
const { AcpHostSettlementError } = await load("../../runtime/session/mcp-lease.js")
const { AcpSteeringRequestError, supportsFork } = await load("../../protocol/v1/connection.js")
const { ReplySegments } = await load("./reply-segments.js")
const { AcpLocalSettlementError } = await load("./local-settlement.js")
        async function manualGoalResume(session, messages, proof) {
  if (proof?.step !== 1 || !Number.isSafeInteger(proof.turn)) return false
  const goals = messages.filter((m) => m.source.kind === 'goal')
  if (
    goals.length !== 1 ||
    messages.some(
      (m) => !['goal', 'time-context', 'runtime-context', 'skill-catalog'].includes(m.source.kind),
    )
  )
    return false
  const { id, source } = goals[0]
  if (
    !id ||
    !proof.acceptedMessageIds.includes(id) ||
    !source.goalId ||
    !Number.isSafeInteger(source.revision) ||
    !Number.isSafeInteger(source.round)
  )
    return false
  const owner = session?.identity
  const end = owner?.seq
  if (!Number.isSafeInteger(end) || !owner.readEvents) return false
  const events = await owner.readEvents(0, end)
  if (owner.seq !== end || !Array.isArray(events) || events.length !== end) return false
  const start = events.findLastIndex((e) => e.type === 'turn/start' || e.type === 'turn/end')
  if (start < 1 || events[start].type !== 'turn/start' || events[start].data.turn !== proof.turn) return false
  const step = events.findLastIndex((e) => e.type === 'step/start' || e.type === 'step/end')
  if (step <= start || events[step].type !== 'step/start' || events[step].seq !== proof.startSeq) return false
  const logged = events.slice(step + 1).find((e) => e.type === 'user/message' && e.data.id === id)
    ?.data.source
  if (
    logged?.kind !== 'goal' ||
    logged.goalId !== source.goalId ||
    logged.revision !== source.revision ||
    logged.round !== source.round
  )
    return false
  const change = events.findLastIndex((e) => e.type === 'goal/change')
  if (
    change < 0 ||
    change >= start ||
    events.slice(change + 1, start).some((e) => e.type === 'turn/start' || e.type === 'turn/end')
  )
    return false
  const d = events[change].data
  return (
    d.operation === 'resume' &&
    d.goal?.phase === 'active' &&
    d.goal.id === source.goalId &&
    d.goal.revision === source.revision &&
    d.roundsStarted + 1 === source.round
  )
}
function pickedCommand(messages) {
  const picked = messages.filter(
    ({ source }) =>
      source.kind === 'user' &&
      (!source.principal || source.principal.kind === 'owner') &&
      /^sat-command-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(source.rpcId),
  )
  if (!picked.length) return
  const [m] = picked
  // A queue can combine inputs. Do not let other user text, plugin notices,
  // custom instructions, or attachment placeholders become command arguments.
  const part = m.content[0]
  if (
    picked.length !== 1 ||
    part?.type !== 'text' ||
    !/^[/$]\S+/.test(part.text) ||
    m.content.slice(1).some((p) => p.type !== 'image') ||
    messages.some(
      (x) => x !== m && !['time-context', 'runtime-context', 'skill-catalog'].includes(x.source.kind),
    )
  )
    throw new Error('当前回合还有其他输入，请单独发送内核命令。')
  return part.text
}
/** ACP profile as an ordinary DSH LLM provider route. */
/// <reference types="node" />







































































/** Prove the seed ends at a committed binding boundary, with an explicit position for older history. */
function isExactForkCut(session, parentSessionId, parentBinding) {
    if (session === undefined || session.facts.inheritedRemaining !== 0)
        return false;
    return forkReplayMatchesBinding(session.facts.forkReplay, parentSessionId, parentBinding);
}
function approvalFailureMessage(zh, failure) {
    if (!failure)
        return;
    if (failure.kind === 'denied')
        return zh
            ? '部分操作未通过 Codex 自动审批。请展开本轮失败的步骤查看详情。'
            : 'Some actions did not pass Codex auto-review. Expand the failed steps for details.';
    const time = failure.retryAt;
    return zh
        ? 'Codex 自动审批提示额度已用完。' + (time ? `请在 ${time} 重试。` : '请在「套餐与额度」或 Codex 中查看用量。')
        : 'Codex auto-review reported that your usage limit was reached. ' +
            (time ? `Try again at ${time}.` : 'Check your usage in Plan and quota or in Codex.');
}
function emptyResponseMessage(isChinese, hasFailedTool) {
    if (hasFailedTool)
        return isChinese
            ? '工具调用失败，ACP 智能体结束本轮时未返回可见回复。请查看失败步骤的详情。'
            : 'A tool call failed, and the ACP agent ended this turn without a visible response. See the failed step for details.';
    return isChinese ? 'ACP 智能体结束本轮时未返回可见回复。' : 'ACP agent completed without a visible response';
}
function finishReason(stopReason, locale, codeBuddyResponse) {
    if (stopReason === 'end_turn')
        return { kind: 'stop' };
    if (stopReason === 'max_tokens')
        return { kind: 'max-tokens' };
    const isChinese = locale !== undefined && /^zh(?:[-_]|$)/i.test(locale);
    if (stopReason === 'refusal')
        return {
            kind: 'error',
            failure: (codeBuddyResponse && codeBuddyRefusalFailure(codeBuddyResponse, isChinese)) ?? {
                code: 'ACP_REFUSAL',
                message: isChinese
                    ? 'ACP 智能体拒绝了此请求。继续对话时，它会跳过本轮内容。'
                    : 'The ACP agent declined this request. When you continue, it will skip this turn.',
            },
        };
    if (stopReason === 'max_turn_requests')
        return {
            kind: 'error',
            failure: {
                code: 'ACP_MAX_TURN_REQUESTS',
                message: isChinese ? 'ACP 智能体已达到本轮请求次数上限。' : 'The ACP agent reached its turn request limit.',
            },
        };
    if (stopReason === 'cancelled')
        return { kind: 'aborted', failure: { code: 'ACP_ABORTED', message: 'ACP prompt was cancelled' } };
    return {
        kind: 'error',
        failure: {
            code: 'ACP_PROTOCOL_ERROR',
            message: isChinese
                ? '无法识别 Agent 返回的结束状态。请先核对已完成的操作，再决定是否继续。'
                : 'The Agent returned an unrecognized stop reason. Check which actions finished before continuing.',
        },
    };
}
/** One independent adapter and runtime per configured ACP profile. */
class DeferredWorkflows {
  pending = new WeakMap()

  accepts(option, value) {
    if (option?.type === 'boolean') return typeof value === 'boolean'
    return (
      option?.type === 'select' &&
      (value === 'on' || value === 'off') &&
      option.options.some((entry) =>
        'options' in entry ? entry.options.some((item) => item.value === value) : entry.value === value,
      )
    )
  }

  schedule(session, runtime, value) {
    const turn = session.facts.openSteps.at(-1)?.turn
    const option = runtime?.configOptions?.find((o) => o.id === 'ultracode')
    if (
      !session.facts.turnOpen ||
      !Number.isInteger(turn) ||
      !runtime?.acpSessionId ||
      !this.accepts(option, value)
    )
      throw new Error('当前会话无法预设动态工作流，请稍后重试。')
    if (option.currentValue === value && !this.pending.get(session.identity)?.applying)
      this.pending.delete(session.identity)
    else this.pending.set(session.identity, { turn, value, binding: runtime.acpSessionId })
  }

  snapshot(session, runtime, view) {
    const next = this.pending.get(session?.identity)
    if (!next || next.binding !== runtime?.acpSessionId || view.freshness !== 'live') return view
    const state = next.value === true || next.value === 'on' ? 'On' : 'Off'
    // Keep currentValue truthful for other consumers and the menu checkmark.
    return {
      ...view,
      configOptions:
        view.configOptions?.map((option) =>
          option.id === 'ultracode' ? { ...option, name: 'Ultracode · Next: ' + state } : option,
        ) ?? null,
    }
  }

  async apply(session, runtime, turn, signal) {
    const owner = session?.identity
    const next = this.pending.get(owner)
    if (!next || !Number.isInteger(turn) || turn <= next.turn) return
    if (next.binding !== runtime.acpSessionId) {
      this.pending.delete(owner)
      return
    }
    const option = () => runtime.configOptions?.find((o) => o.id === 'ultracode')
    signal?.throwIfAborted()
    next.applying = true
    try {
      if (!this.accepts(option(), next.value))
        throw new Error('当前模型不再支持动态工作流，请检查模型后重试。')
      if (option().currentValue !== next.value)
        await runtime.setConfigOption('ultracode', next.value, undefined, signal)
      if (runtime.acpSessionId !== next.binding || option()?.currentValue !== next.value)
        throw new Error('Claude 未确认动态工作流设置，本轮未发送。')
    } finally {
      // A rejected setting must not silently retry or block every future turn.
      if (this.pending.get(owner) === next) this.pending.delete(owner)
    }
  }
}

        return { executionStream(options, generation, handoff, contentOffset = 0, confirmedSwitch) {
        const self = this;
        return (async function* () {
            assertConversationRequest(options, self.hostRoot);
            const sessionKey = String(options.sessionId ?? '');
            if (sessionKey.length === 0)
                throw LlmError.fromFailure({ message: 'ACP requires a DSH session id', code: 'ACP_SESSION_UNAVAILABLE' });
            await self.sessionControls.waitForSessionControlWrite(sessionKey, options.signal);
            const opening = self.handoffs.get(sessionKey);
            if (opening?.stream === handoff)
                opening.waitingForLaunchControls = false;
            if (self.sidecar === undefined)
                throw LlmError.fromFailure({
                    message: 'ACP sidecar is unavailable; the Agent binding cannot be made durable',
                    code: 'ACP_BINDING_UNAVAILABLE',
                });
            const durableSidecar = self.sidecar;
            const session = self.sessionOf(sessionKey);
            const managedRoute = isAcpAgentManagedModel(options.model);
            const selection = acpModelSelection(options.model);
            const verifiedNamed = selection.kind === 'declared-model' &&
                session?.committedNamedModel?.(options.provider) === true &&
                self.supportsNamedModelSwitch(options.provider);
            if (managedRoute && !session?.managedModelRoute?.(options.provider))
                throw managedModelUnavailable();
            let admissionProof;
            let messages;
            try {
                messages = admitCurrentStep(options, session, (proof) => {
                    admissionProof = proof;
                });
            }
            catch (error) {
                if (error instanceof AcpAdmissionError)
                    throw LlmError.fromFailure({ message: error.message, code: error.code });
                throw error;
            }
            let references = admitAcpInput(self.hostRoot, sessionKey, messages);
            // After a crash the dispatch guard can be the only durable evidence.
            // A Host restart instruction cannot authorize reconnect or a new session.
            // The ledger still checks for races atomically at the send boundary.
            if (messages.some(isAutoResumeMessage) && (await durableSidecar.blockUnconfirmedAutoResume(sessionKey)))
                throw LlmError.fromFailure({
                    code: 'ACP_RECOVERY_REQUIRED',
                    message: hostLocale(self.hostRoot)?.startsWith('zh')
                        ? '上次请求的结果尚未确认。自动继续已暂停，请先核对上次操作。'
                        : 'Automatic continuation paused. Check the outcome of the previous ACP request.',
                });
            // Our previous stream and its local settlement have drained at admission.
            // A crash may have left a send guard without a recovery row. Do not start
            // an Agent or overwrite that evidence with a generic load failure.
            const prior = await durableSidecar.readRecoveryState(sessionKey, 'idle');
            if (prior?.kind === 'outcome-unknown' &&
                prior.cause === 'dispatch-unconfirmed' &&
                !hasReconnectableDispatch(prior))
                throw LlmError.fromFailure({
                    code: 'ACP_RECOVERY_REQUIRED',
                    message: hostLocale(self.hostRoot)?.startsWith('zh')
                        ? '上次操作可能已经执行。请先核对结果，再重新连接原会话。本条消息尚未发送。'
                        : 'The last action may have completed. Check the result and reconnect the original session. This message was not sent.',
                });
            // The route ID can survive replacement of the CLI between pre-step and prepareCall.
            // Verify the immutable generation before acquiring a transport or sending any context.
            if (messages.some(({ source }) => (source.kind === 'acp-handoff' && source.launchIdentity !== generation?.id) ||
                (source.kind === 'dsh-acp-adapter/agent-task' && source.profileIdentity !== generation?.id)))
                throw LlmError.fromFailure({
                    message: 'The Agent selected for this request changed.',
                    code: 'ACP_PROMPT_NOT_DISPATCHED',
                });
            const launchScopes = messages.flatMap(({ source }) => (source.kind === 'acp-handoff' || source.kind === 'dsh-acp-adapter/agent-task') && source.launchScope
                ? [source.launchScope]
                : []);
            const transferring = messages.some(({ source }) => source.kind === 'dsh-acp-adapter/agent-task' || (source.kind === 'acp-handoff' && source.part === 'delivery'));
            const verifyTransferLocation = (beforeWire = false) => {
                if ((transferring && self.hostRoot && !hasLocalToolHost(self.hostRoot, sessionKey)) ||
                    launchScopes.some((expected) => !sameTransferLocation(session?.transferLocation, expected))) {
                    const error = new AcpPromptNotDispatchedError(false, 'working-location');
                    if (beforeWire)
                        throw error;
                    throw LlmError.fromFailure({ message: error.message, code: error.code }, { cause: error });
                }
            };
            verifyTransferLocation();
            const sessionFacts = session?.facts;
            const firstTurnDraft = sessionFacts?.firstTurnOptions?.provider === options.provider
                ? firstTurnOptionsForModel(sessionFacts.firstTurnOptions, options.model)
                : undefined;
            const pendingFirstOptions = firstTurnDraft?.choices.length ? firstTurnDraft : undefined;
            const selectionRevision = sessionFacts?.preselectionRevision;
            const retries = messages.filter((message) => message.source.kind === managedModelResendSource);
            let originalInputSeq = session?.facts.openSteps.at(-1)?.directInput?.seq;
            let confirmedRetry;
            if (retries.length) {
                const retry = retries[0];
                if (!(managedRoute || verifiedNamed || session?.firstTurnAcpRoute?.(options.provider)) ||
                    retries.length !== 1 ||
                    retry.source.kind !== managedModelResendSource ||
                    messages.some((message) => message.source.kind === 'user'))
                    throw managedModelUnavailable();
                const recovered = await session?.readCommittedModelRetry?.(retry.source.failureSeq, options.signal, retry.id);
                const binding = await durableSidecar.readLatestBinding(sessionKey);
                if (!recovered?.ticket.committed ||
                    binding?.status !== 'ok' ||
                    recovered.ticket.bindingKey !== acpCanonicalHash16(modeIntentBindingKey(binding.binding)) ||
                    (await durableSidecar.readDispatch(sessionKey, recovered.ticket.committed.dispatchKey)))
                    throw managedModelUnavailable();
                const target = recovered.ticket.modelConfirmation;
                if (target?.provider === options.provider && target.model === options.model) {
                    // A persisted inbox notice cannot restore the user's one-use authority after a restart.
                    confirmedRetry = recovered.confirmedModel ?? (() => false);
                }
                else if (recovered.confirmedModel)
                    throw managedModelUnavailable();
                originalInputSeq = recovered.ticket.committed.inputSeq;
                messages = messages.map((input) => (input.id === retry.id ? recovered.input : input));
                // The retry notice itself does not carry the sender of the original input.
                references = admitAcpInput(self.hostRoot, sessionKey, messages);
            }
            const captureRemoteCancellationHook = (proof) => proof === undefined
                ? undefined
                : session?.captureRemoteCancelledTurn?.({ turn: proof.turn, step: proof.step, startSeq: proof.startSeq });
            let remoteCancellationHook = captureRemoteCancellationHook(admissionProof);
            // Only admitted model requests may change the native tool directory.
            // Missing schemas are retained as missing and therefore fail closed.
            self.admittedToolSchemas.set(sessionKey, options.tools);
            self.admittedToolSchemaOwners.set(sessionKey, session?.identity ?? session ?? self);
            const profile = generation?.config;
            if (profile === undefined || generation === undefined)
                throw LlmError.fromFailure({
                    message: `ACP profile "${self.profileId}" is no longer configured`,
                    code: 'ACP_UNKNOWN_PROFILE',
                });
            if (!self.subprocess.ok)
                throw LlmError.fromFailure({ message: self.subprocess.message, code: 'ACP_SPAWN_FAILURE' });
            const runtimeKey = `${sessionKey}:${generation.id}`;
            const hasIm = messages.some(isImInput);
            const originalImKey = imInputKey(self.hostRoot, sessionKey, messages);
            // A new native user input or a separately receipted IM delivery may restore the exact binding.
            let imProof;
            const interruptedBeforeThisInput = async (state, binding) => {
                if (hasReconnectableDispatch(state) &&
                    binding &&
                    binding.generation === state.generation &&
                    binding.agentSessionId === state.acpSessionId &&
                    binding.provider === state.provider &&
                    admissionProof &&
                    !retries.length) {
                    if (hasIm) {
                        if (!state.imDisconnect)
                            return;
                        imProof ??= await proveImContinuation(self.hostRoot, sessionKey, messages, state.imDisconnect, options.signal);
                        if (!imProof?.(state.imDisconnect))
                            return;
                    }
                    else if (!messages.some((message) => message.source.kind === 'user') && !(await manualGoalResume(session, messages, admissionProof)))
                        return;
                    return self.ledger.interruptedBefore(sessionKey, state.disconnectedDispatchKey, options.provider, admissionProof);
                }
            };
            let verifiedLaunch;
            let continuationSource;
            if (!self.runtimes.has(runtimeKey) || self.launchRestores.has(sessionKey)) {
                const saved = await durableSidecar.readLatestBinding(sessionKey);
                if (saved?.status === 'ok' &&
                    !self.matchesExecutionHost(saved.binding) &&
                    (await durableSidecar.readRecoveryState(sessionKey))?.lastUserAction !== 'rebind-blank') {
                    throw launchRestoreUnavailable('The saved ACP session belongs to a different execution host.');
                }
                if (saved?.status === 'ok' &&
                    !acpLaunchFingerprintsCompatible(saved.binding.launchFingerprint, self.launchFingerprint(profile))) {
                    const recovery = await durableSidecar.readRecoveryState(sessionKey);
                    if (recovery?.lastUserAction !== 'rebind-blank') {
                        const disconnectedDispatchKey = await interruptedBeforeThisInput(recovery, saved.binding);
                        if (opening)
                            opening.waitingForLaunchControls = true;
                        const result = await self.recoverEditedLaunch(sessionKey, saved.binding, profile, {
                            ...(options.signal && { signal: options.signal }),
                            ...(disconnectedDispatchKey && { disconnectedDispatchKey }),
                            allowHistoryContinuation: true,
                        });
                        try {
                            await self.sessionControls.waitForSessionControlWrite(sessionKey, options.signal);
                            options.signal?.throwIfAborted();
                        }
                        catch (error) {
                            const candidate = self.runtimes.get(runtimeKey);
                            if (result.kind === 'unsupported' && candidate)
                                await self.releaseRuntime(runtimeKey, candidate);
                            throw error;
                        }
                        finally {
                            if (opening)
                                opening.waitingForLaunchControls = false;
                        }
                        if (result.kind === 'restored')
                            verifiedLaunch = result.binding;
                        else
                            continuationSource = result.binding;
                    }
                }
            }
            const priorGeneration = [...self.runtimes.keys()].find((key) => key.startsWith(`${sessionKey}:`));
            if (priorGeneration !== undefined && priorGeneration !== runtimeKey) {
                // Never silently start a new ACP session after a profile identity edit: doing so would lose
                // the remote context while DSH still shows the old conversation.
                if (self.sidecar !== undefined) {
                    const recovery = await self.sidecar.readRecoveryState(sessionKey);
                    if ((recovery && recovery.kind !== 'healthy' && recovery.cause !== 'profile-changed') ||
                        (await self.sidecar.hasUncertainDispatch(sessionKey)))
                        throw LlmError.fromFailure({
                            message: recovery?.detail ?? 'The previous ACP operation requires recovery.',
                            code: 'ACP_RECOVERY_REQUIRED',
                        });
                    await self.recovery.block(sessionKey, {
                        kind: 'reconciliation-required',
                        cause: 'profile-changed',
                        detail: 'The ACP profile changed while this DSH session was active; restore the original profile or explicitly rebind blank',
                    });
                }
                throw LlmError.fromFailure({
                    message: 'ACP profile changed; recover or start a new DSH session before continuing',
                    code: 'ACP_PROFILE_CHANGED',
                });
            }
            const runtimeCwd = self.canonicalCwd(session?.workingDirectory);
            self.assertLocalWorkingDirectory(runtimeCwd);
            let runtime = self.runtimes.get(runtimeKey) ?? self.createRuntime(sessionKey, profile, runtimeCwd);
            if (self.replacedBindingKeys.has(runtime))
                verifiedLaunch ??= self.runtimeBindings.get(runtime);
            const previousOwner = self.runtimeOwners.get(runtime);
            if (previousOwner &&
                previousOwner !== (session?.identity ?? session) &&
                hasDelegatedModePolicy(self.hostRoot, session, self.profileId))
                throw delegatedModeUnavailable(hostLocale(self.hostRoot));
            self.runtimes.set(runtimeKey, runtime);
            if (session !== undefined)
                self.runtimeOwners.set(runtime, session.identity ?? session);
            let retainHealthyRuntimeAfterNotDispatched = false;
            let retainCancelledRuntimeForRefreshRetry = false;
            let bindingForModeRestore;
            let reconnectLifetime;
            let terminalSettlementLifetime;
            let stopWatchingTerminalOutcomes;
            let stopWatchingNativeBlocks;
            try {
                let validatedPrompt;
                const satCommand = pickedCommand(messages);
                let persistedRecovery;
                let forceBlank = false;
                const originalDisconnect = async () => {
                    const state = await durableSidecar.readRecoveryState(sessionKey);
                    if (!hasReconnectableDispatch(state))
                        return;
                    const saved = await durableSidecar.readLatestBinding(sessionKey);
                    if (saved?.status !== 'ok')
                        return;
                    const key = await interruptedBeforeThisInput(state, saved.binding);
                    if (key)
                        return { key, binding: saved.binding, imDisconnect: state.imDisconnect };
                };
                const reconnectSignal = () => {
                    reconnectLifetime ??= self.sessionOperationLifetime(sessionKey, session?.identity ?? session, options.signal);
                    if (self.runtimes.get(runtimeKey) !== runtime)
                        throw new DOMException('ACP session was closed during reconnect', 'AbortError');
                    return reconnectLifetime.signal;
                };
                const setupOriginal = originalSessionSetup(options.signal, reconnectSignal, () => runtime.close());
                let promptSystem;
                // Capability negotiation is deliberately before session/new, restore,
                // WAL, or prompt. Invalid/unsupported input therefore cannot create an
                // ACP session or a durable dispatch record.
                try {
                    // Only the real runtime exposes the side-effect-free initialize seam.
                    // Legacy test/embedding runtimes must not be started here: start() may
                    // create session/new, and doing it before fork/restore both duplicates
                    // setup and makes a fork look like a blank session.
                    if (runtime.initialize !== undefined) {
                        try {
                            await setupOriginal((signal) => runtime.initialize(signal), async () => !!(await originalDisconnect()));
                        }
                        catch (error) {
                            if (options.signal?.aborted ||
                                reconnectLifetime?.signal.aborted ||
                                self.runtimes.get(runtimeKey) !== runtime)
                                throw error;
                            const interrupted = await originalDisconnect();
                            if (!interrupted) {
                                const hint = retryableRestoreMessage(error, hostLocale(self.hostRoot), true);
                                if (!hint || (await durableSidecar.readLatestBinding(sessionKey))?.status !== 'ok')
                                    throw error;
                                throw LlmError.fromFailure({
                                    message: hint,
                                    code: error instanceof AcpClientError ? error.code : 'ACP_RECONNECT_REQUIRED',
                                }, { cause: error });
                            }
                            await self.recovery.block(sessionKey, {
                                kind: 'reconnect-required',
                                cause: 'load-failed',
                                detail: redactSecretText(String(error)).slice(0, 1024),
                                ...(retryableRestoreReason(error) && {
                                    disconnectedDispatchKey: interrupted.key,
                                    ...(interrupted.imDisconnect && { imDisconnect: interrupted.imDisconnect }),
                                }),
                            }, interrupted.binding, 'ACP_RECONNECT_REQUIRED', retryableRestoreMessage(error, hostLocale(self.hostRoot), true) ??
                                unsentAfterRestoreFailure(hostLocale(self.hostRoot), false));
                        }
                    }
                    persistedRecovery = await durableSidecar.readRecoveryState(sessionKey);
                    forceBlank = persistedRecovery?.lastUserAction === 'rebind-blank';
                    const modelContextSnapshots = session?.currentModelContextSnapshots?.();
                    promptSystem = hostSystemPrompt(options);
                    const previous = runtime.acpSessionId === undefined || self.runtimeBindings.get(runtime)?.historyContinuationSource
                        ? await durableSidecar.readLatestBinding(sessionKey)
                        : undefined;
                    const live = runtime.liveAgentCapabilities;
                    const preparingHistory = previous?.status === 'ok' &&
                        ((previous.binding.committedPromptOrdinal === 0 &&
                            previous.binding.historyContinuationSource !== undefined) ||
                            (runtime.acpSessionId === undefined &&
                                live !== undefined &&
                                live.loadSession !== true &&
                                live.sessionCapabilities?.resume == null));
                    const deliveredSystem = forceBlank || preparingHistory ? undefined : self.deliveredHostInstructions.get(runtime);
                    // A session that ACP never executed may already hold conversation:
                    // another plugin answered this route, or an earlier turn failed
                    // before any Agent session existed. Its first Agent session receives
                    // that conversation and the host instructions admitted back then.
                    // History from before this route was selected is never replayed.
                    const facts = session?.facts;
                    const undeliveredStart = !forceBlank &&
                        session !== undefined &&
                        session.header?.isSeeded !== true &&
                        session.header?.parentSession === undefined &&
                        facts?.priorSemanticHistory === true &&
                        !facts.acpReplaySeen &&
                        facts.soleRequestProvider === options.provider &&
                        (await durableSidecar.readLatestBinding(sessionKey)) === undefined;
                    const promptOptions = {
                        ...(deliveredSystem === promptSystem ? {} : { system: promptSystem }),
                        ...(modelContextSnapshots === undefined ? {} : { modelContextSnapshots }),
                        ...(forceBlank || preparingHistory || undeliveredStart
                            ? { reboundAgentInstructions: options.messages }
                            : {}),
                        ...(undeliveredStart ? { undeliveredHistory: options.messages } : {}),
                        skillRoute: skillRouteForTools(options.tools),
                        imageEnabled: runtime.agentCapabilities?.promptCapabilities?.image === true,
                        ...(self.attachments === undefined ? {} : { attachments: self.attachments }),
                        signal: options.signal ?? new AbortController().signal,
                    };
                    validatedPrompt = await prepareAcpPrompt(messages, promptOptions);
                }
                catch (error) {
                    await self.releaseRuntime(runtimeKey, runtime);
                    if (error instanceof AcpPromptContentError)
                        throw LlmError.fromFailure({ message: error.message, code: 'ACP_INPUT_NOT_SUPPORTED' });
                    throw error;
                }
                let prompt = validatedPrompt.content;
                let historyNotice = false;
                let verifyHistoryTarget;
                const dispatchKey = acpCanonicalHash16({
                    provider: options.provider,
                    model: options.model,
                    generation: generation.id,
                    acceptedMessageIds: messages.map((message) => String(message.id)),
                });
                let needsModelConfirmation = false;
                const recordUnsentModelInput = async () => {
                    if ((managedRoute || verifiedNamed || pendingFirstOptions || retries.length) &&
                        admissionProof &&
                        originalInputSeq !== undefined &&
                        !options.signal?.aborted) {
                        const original = messages.find((message) => message.source.kind === 'user');
                        const bound = self.runtimeBindings.get(runtime);
                        if (bound &&
                            original?.source.kind === 'user' &&
                            'rpcId' in original.source &&
                            !(await durableSidecar.readDispatch(sessionKey, dispatchKey))) {
                            session?.recordUndispatchedModelInput?.({
                                turn: admissionProof.turn,
                                step: admissionProof.step,
                                messageId: original.id,
                                requestId: original.source.rpcId,
                                bindingKey: acpCanonicalHash16(modeIntentBindingKey(bound)),
                                committed: { inputSeq: originalInputSeq, dispatchKey },
                                ...(needsModelConfirmation && {
                                    modelConfirmation: { provider: options.provider, model: options.model },
                                }),
                            });
                        }
                    }
                };
                // The anchor is a host-side observability aid, not model input. It is
                // deliberately attempted after the direct-user admission proof and
                // before any ACP prompt; unsupported stock hosts degrade to sidecar
                // evidence and retain the native DSH surface unchanged.
                // The sidecar is the DSH-session ↔ ACP-session binding source of truth.
                // Read it before any ACP prompt and fail closed on a durable recovery
                // gate. A blank session may establish a new binding; an existing binding
                // must restore that exact remote session and never silently create one.
                // A rebind request is a durable, explicit instruction to establish a
                // new blank ACP session on the next turn while retaining the old binding
                // as audit history. This also survives a host restart between clicks.
                const priorBindingForRebind = forceBlank
                    ? await self.sidecar?.readLatestBinding(sessionKey)
                    : undefined;
                const existingBinding = forceBlank ? undefined : await durableSidecar.readLatestBinding(sessionKey);
                if (existingBinding?.status === 'outdated') {
                    await self.recovery.block(sessionKey, {
                        kind: 'reconciliation-required',
                        cause: 'binding-outdated',
                        detail: 'The ACP binding record is malformed and cannot be used safely',
                    });
                }
                let binding = existingBinding?.status === 'ok' ? existingBinding.binding : undefined;
                if (session && binding)
                    beginFileSession(session.identity ?? session, true);
                const interruptedDispatchKey = await interruptedBeforeThisInput(persistedRecovery, binding);
                const deferredDirectoryHandoff = persistedRecovery?.kind === 'reconnect-required' &&
                    persistedRecovery.cause === 'cwd-handoff-pending' &&
                    binding !== undefined &&
                    persistedRecovery.provider === binding.provider &&
                    persistedRecovery.acpSessionId === binding.agentSessionId &&
                    persistedRecovery.generation === binding.generation &&
                    persistedRecovery.targetCwd === self.canonicalCwd(session?.workingDirectory);
                if (interruptedDispatchKey === undefined &&
                    persistedRecovery !== undefined &&
                    persistedRecovery.kind !== 'healthy' &&
                    !forceBlank &&
                    !deferredDirectoryHandoff &&
                    !(persistedRecovery.kind === 'reconciliation-required' &&
                        (persistedRecovery.cause === 'capability-missing' ||
                            (continuationSource && persistedRecovery.cause === 'profile-changed')) &&
                        binding &&
                        persistedRecovery.acpSessionId === binding.agentSessionId &&
                        persistedRecovery.provider === binding.provider &&
                        persistedRecovery.generation === binding.generation &&
                        runtime.liveAgentCapabilities !== undefined &&
                        runtime.liveAgentCapabilities.loadSession !== true &&
                        runtime.liveAgentCapabilities.sessionCapabilities?.resume == null)) {
                    throw LlmError.fromFailure({
                        message: persistedRecovery.kind === 'session-lost' ||
                            (persistedRecovery.kind === 'reconnect-required' && persistedRecovery.cause === 'load-failed')
                            ? unsentAfterRestoreFailure(hostLocale(self.hostRoot), persistedRecovery.kind === 'session-lost')
                            : (persistedRecovery.detail ?? 'ACP session requires recovery before another prompt'),
                        code: 'ACP_RECOVERY_REQUIRED',
                    });
                }
                bindingForModeRestore = binding;
                if (binding === undefined)
                    self.sessionControls.forget(sessionKey);
                const currentFingerprint = await self.launchFingerprint(profile);
                const canonicalCwd = self.canonicalCwd(session?.workingDirectory);
                if (canonicalCwd !== runtimeCwd) {
                    await self.recovery.block(sessionKey, {
                        kind: 'reconciliation-required',
                        cause: 'cwd-changed',
                        detail: `The session working directory changed from ${runtimeCwd} to ${canonicalCwd} during ACP setup`,
                    }, binding);
                }
                if (binding !== undefined) {
                    if (binding.provider !== options.provider || binding.profileId !== self.profileId) {
                        await self.recovery.block(sessionKey, {
                            kind: 'reconciliation-required',
                            cause: 'backend-conflict',
                            detail: 'The saved ACP binding belongs to another provider or profile',
                        }, binding);
                    }
                    if (!self.matchesExecutionHost(binding))
                        throw launchRestoreUnavailable('The saved ACP session belongs to a different execution host.');
                    if (binding.workspaceId !== undefined && binding.workspaceId !== session?.transferLocation?.workspaceId) {
                        await self.recovery.block(sessionKey, {
                            kind: 'reconciliation-required',
                            cause: 'cwd-changed',
                            detail: 'The saved ACP session belongs to a different workspace.',
                        }, binding);
                    }
                    if (deferredDirectoryHandoff &&
                        session !== undefined &&
                        acpLaunchFingerprintsCompatible(binding.launchFingerprint, currentFingerprint)) {
                        binding = await self.forkWorkingDirectory(sessionKey, session, binding, runtimeKey, runtime, profile, canonicalCwd, options.signal ?? new AbortController().signal);
                        runtime = self.runtimes.get(runtimeKey);
                        bindingForModeRestore = binding;
                    }
                    if (binding.canonicalCwd !== canonicalCwd) {
                        await self.recovery.block(sessionKey, {
                            kind: 'reconciliation-required',
                            cause: 'cwd-changed',
                            detail: `The session working directory changed from ${binding.canonicalCwd} to ${canonicalCwd}`,
                        }, binding);
                    }
                    const editedHistorySource = continuationSource !== undefined && acpCanonicalHash16(binding) === acpCanonicalHash16(continuationSource);
                    if (!editedHistorySource && !acpLaunchFingerprintsCompatible(binding.launchFingerprint, currentFingerprint)) {
                        await self.recovery.block(sessionKey, {
                            kind: 'reconciliation-required',
                            cause: 'profile-changed',
                            detail: 'The ACP launch configuration no longer matches the saved session binding',
                        }, binding);
                    }
                    const capabilities = runtime.liveAgentCapabilities;
                    const coldWithoutRestore = editedHistorySource ||
                        (runtime.acpSessionId === undefined &&
                            capabilities !== undefined &&
                            capabilities.loadSession !== true &&
                            capabilities.sessionCapabilities?.resume == null);
                    const pendingHistory = binding.committedPromptOrdinal === 0 && binding.historyContinuationSource !== undefined;
                    if (coldWithoutRestore || pendingHistory) {
                        const original = binding;
                        const proof = admissionProof;
                        const owner = session?.identity ?? session;
                        const expectedLocation = session?.transferLocation;
                        const current = () => {
                            const live = self.sessionOf(sessionKey);
                            return (!!session &&
                                (live?.identity ?? live) === owner &&
                                runtime === self.runtimes.get(runtimeKey) &&
                                original.executionHost === 'local' &&
                                self.subprocess.ok &&
                                self.subprocess.seam?.localExecution === true &&
                                self.models.generationOfSnapshot(snapshotProfile(self.readConfig()))?.id === generation.id &&
                                !!expectedLocation &&
                                sameTransferLocation(live?.transferLocation, expectedLocation) &&
                                original.workspaceId !== undefined &&
                                original.workspaceId === expectedLocation.workspaceId &&
                                self.canonicalCwd(live?.workingDirectory) === original.canonicalCwd &&
                                !options.signal?.aborted);
                        };
                        const context = proof &&
                            session?.historyContinuationGuard &&
                            (await permittedContinuation(sessionKey, original, options.messages, proof.acceptedMessageIds, proof.startSeq, session.historyContinuationGuard, hasIm
                                ? async (marker) => {
                                    const fence = marker.imDelivery;
                                    if (!fence)
                                        return;
                                    const verify = await proveImContinuation(self.hostRoot, sessionKey, messages, fence, options.signal);
                                    return verify && (() => verify(fence));
                                }
                                : undefined, options.signal));
                        const historyCurrent = context?.current;
                        if (!current() ||
                            !context ||
                            !historyCurrent?.() ||
                            !proof ||
                            proof.startSeq < original.dshCommittedSeq ||
                            interruptedDispatchKey ||
                            retries.length ||
                            session?.facts.soleRequestProvider !== options.provider ||
                            (!hasIm && !messages.some((m) => m.source.kind === 'user')) ||
                            runtime.cancelledSessionRefreshPending ||
                            runtime.hasPendingHostCalls?.() ||
                            runtime.hasRetainedHostFeedback?.() ||
                            runtime.hasUncommittedHostFeedback?.() ||
                            (await durableSidecar.hasUncertainDispatch(sessionKey)))
                            throw LlmError.fromFailure({
                                code: 'ACP_RECONCILIATION_REQUIRED',
                                message: hostLocale(self.hostRoot)?.startsWith('zh')
                                    ? '原 Agent 会话不支持恢复，无法确认有可向当前目标复用的已完成对话。这条消息尚未发送。'
                                    : 'The previous Agent session cannot be restored and no authorized settled conversation is available for this request.',
                            });
                        verifyHistoryTarget = () => {
                            if (!current() || !historyCurrent())
                                throw new AcpPromptNotDispatchedError(false, 'working-location');
                        };
                        if (coldWithoutRestore) {
                            binding = await startHistoryContinuation({
                                runtime,
                                source: original,
                                sidecar: durableSidecar,
                                sessionId: sessionKey,
                                editedSource: editedHistorySource,
                                locale: hostLocale(self.hostRoot),
                                verify: verifyHistoryTarget,
                                startSeq: proof.startSeq,
                                launch: currentFingerprint,
                                signal: options.signal,
                            });
                            self.sessionControls.advanceBinding(sessionKey, original, binding);
                        }
                        else if (runtime.acpSessionId !== binding.agentSessionId) {
                            await self.recovery.restoreBinding(sessionKey, runtime, binding, options.signal);
                        }
                        const destination = binding;
                        self.runtimeBindings.set(runtime, destination);
                        bindingForModeRestore = destination;
                        const permissionKey = destination.historyControlKey;
                        const verifyOwner = verifyHistoryTarget;
                        verifyHistoryTarget = () => {
                            verifyOwner();
                            if (runtime.acpSessionId !== destination.agentSessionId ||
                                self.runtimeBindings.get(runtime) !== destination ||
                                !permissionKey ||
                                permissionKey !== historyControlKey(runtime))
                                throw new AcpPromptNotDispatchedError(false, 'agent-settings');
                        };
                        // Keep this one-time context outside the suppressible Host prefix. Recompute from the
                        // current projection if the draft is rejected before transport dispatch.
                        const prefix = validatedPrompt.projection?.prefixLength ?? 0;
                        prompt = [
                            ...prompt.slice(0, prefix),
                            { type: 'text', text: generatedContextBlock(context.text) },
                            ...prompt.slice(prefix),
                        ];
                        historyNotice = true;
                    }
                    else {
                        if (typeof runtime.restore !== 'function') {
                            await self.recovery.block(sessionKey, {
                                kind: 'reconciliation-required',
                                cause: 'capability-missing',
                                detail: 'This ACP runtime cannot restore the saved Agent session',
                            }, binding);
                        }
                        self.runtimeBindings.set(runtime, binding);
                        try {
                            const original = binding;
                            await setupOriginal((signal) => self.recovery.restoreBinding(sessionKey, runtime, original, signal, managedRoute ||
                                verifiedNamed ||
                                pendingFirstOptions ||
                                (original.committedPromptOrdinal === 0 &&
                                    hasDelegatedModePolicy(self.hostRoot, session, self.profileId))
                                ? { requireFreshConfig: true }
                                : undefined), () => interruptedDispatchKey !== undefined);
                            reconnectLifetime?.signal.throwIfAborted();
                            if (interruptedDispatchKey !== undefined && runtime.acpSessionId !== binding.agentSessionId)
                                throw new Error('The Agent did not restore the original session ID');
                        }
                        catch (error) {
                            const cancelledRefreshPending = runtime.cancelledSessionRefreshPending === true;
                            if ((error instanceof AcpSessionRefreshRetryError || error instanceof AcpSessionRefreshAbortedError) &&
                                cancelledRefreshPending) {
                                // The previous prompt has a confirmed cancelled terminal and its
                                // result is already settled. Keep the original binding/runtime
                                // marker so a later user request can retry session/load without
                                // creating a recovery gate or dispatching this prompt.
                                retainCancelledRuntimeForRefreshRetry = true;
                                throw LlmError.fromFailure({ message: error.message, code: error.code }, { cause: error });
                            }
                            if (options.signal?.aborted === true && cancelledRefreshPending) {
                                retainCancelledRuntimeForRefreshRetry = true;
                                throw abortReason(options.signal);
                            }
                            if (reconnectLifetime?.signal.aborted || self.runtimes.get(runtimeKey) !== runtime)
                                throw error;
                            await self.releaseRuntime(runtimeKey, runtime);
                            // Original setup rethrows the signal reason when Stop interrupts restore, before any prompt.
                            // A later Stop during teardown must not hide a failed idle restore or replace an uncertain dispatch.
                            if (options.signal?.aborted && (error === options.signal.reason || interruptedDispatchKey !== undefined))
                                throw abortReason(options.signal);
                            const detail = `ACP session restore failed: ${error instanceof Error ? error.message : String(error)}`;
                            const recovery = classifyRestoreFailure(error, binding.agentSessionId);
                            const retryHint = recovery.kind === 'reconnect-required'
                                ? retryableRestoreMessage(error, hostLocale(self.hostRoot), true)
                                : undefined;
                            if (retryHint &&
                                !interruptedDispatchKey &&
                                (!persistedRecovery || persistedRecovery.kind === 'healthy')) {
                                // This is pre-prompt setup. Leave the previous binding and all dispatch receipts as they were.
                                const auth = error instanceof AcpClientError && error.kind === 'auth_required';
                                throw LlmError.fromFailure({
                                    code: auth ? error.code : recovery.code,
                                    message: retryHint,
                                }, { cause: error });
                            }
                            await self.recovery.block(sessionKey, {
                                kind: recovery.kind,
                                cause: recovery.cause,
                                detail,
                                ...(retryHint &&
                                    interruptedDispatchKey && {
                                    disconnectedDispatchKey: interruptedDispatchKey,
                                    ...(persistedRecovery?.imDisconnect && { imDisconnect: persistedRecovery.imDisconnect }),
                                }),
                            }, binding, recovery.code, retryHint ??
                                (interruptedDispatchKey === undefined
                                    ? undefined
                                    : unsentAfterRestoreFailure(hostLocale(self.hostRoot), recovery.kind === 'session-lost')));
                        }
                    }
                }
                else {
                    let forkOutcome;
                    let forkReason;
                    let forkParentSessionId;
                    let forkParentAgentSessionId;
                    let forkParentBinding;
                    let forked = false;
                    const ordinaryFork = session?.header?.isSeeded && session.header.parentSession === undefined
                        ? await self.sidecar.readNativeFork(sessionKey)
                        : undefined;
                    const parentSessionId = session?.header?.parentSession ?? ordinaryFork?.sourceSessionId;
                    if (!forceBlank &&
                        session?.header?.isSeeded &&
                        (parentSessionId === undefined ||
                            (ordinaryFork !== undefined && session.inheritedEventCount !== ordinaryFork.atSeq + 1))) {
                        await self.releaseRuntime(runtimeKey, runtime);
                        throw LlmError.fromFailure({
                            message: forkSourceHint(hostLocale(self.hostRoot)),
                            code: 'ACP_FORK_SOURCE_REQUIRED',
                        });
                    }
                    // Explicit blank recovery abandons ACP history; it must not retry the
                    // original delegated fork or require that old parent to remain live.
                    if (!forceBlank && parentSessionId !== undefined) {
                        forkParentSessionId = parentSessionId;
                        const parentLookup = await self.sidecar.readLatestBinding(parentSessionId);
                        const parentBinding = parentLookup?.status === 'ok' ? parentLookup.binding : undefined;
                        forkParentBinding = parentBinding;
                        forkParentAgentSessionId = parentBinding?.agentSessionId;
                        if (parentBinding === undefined) {
                            forkReason = 'parent-binding-unavailable';
                        }
                        else if (parentBinding.provider !== options.provider || parentBinding.profileId !== self.profileId) {
                            forkReason = 'parent-binding-mismatch';
                        }
                        else if (parentBinding.canonicalCwd !== canonicalCwd ||
                            !acpLaunchFingerprintsCompatible(parentBinding.launchFingerprint, currentFingerprint)) {
                            forkReason = 'parent-binding-mismatch';
                        }
                        else {
                            const parentRecovery = await self.sidecar.readRecoveryState(parentSessionId);
                            // A crash can leave only a send guard. Look up the live parent after
                            // both reads because the Host may dispose it during either await.
                            const pending = await durableSidecar.hasUncertainDispatch(parentSessionId);
                            const parent = self.sessionOf(parentSessionId);
                            if (parentRecovery !== undefined && parentRecovery.kind !== 'healthy') {
                                forkReason = 'parent-recovery-required';
                            }
                            else if (parent === undefined) {
                                forkReason = 'parent-binding-unavailable';
                            }
                            else if (parent.facts.turnOpen === true) {
                                forkReason = 'parent-not-idle';
                            }
                            else if (pending) {
                                forkReason = 'parent-recovery-required';
                            }
                            else if (!isExactForkCut(session, parentSessionId, parentBinding)) {
                                forkReason = 'seed-not-latest-semantic-boundary';
                            }
                            else if (typeof runtime.fork !== 'function') {
                                forkReason = 'candidate-not-available';
                            }
                            else {
                                const parentOwner = parent.identity ?? parent;
                                const parentSeq = parent.seq;
                                // Head forks use the negotiated native operation. Private positions are needed only for earlier turns.
                                const replay = session?.facts.forkReplay;
                                const point = replay?.historyForkPoint?.kind === 'codex-message' &&
                                    replay.committedPromptOrdinal === parentBinding.committedPromptOrdinal
                                    ? undefined
                                    : replay?.historyForkPoint;
                                let intentWritten = false;
                                const assertParentUnchanged = () => {
                                    const current = self.sessionOf(parentSessionId);
                                    if (point !== undefined &&
                                        self.runtimeForSession(parentSessionId)?.isHistoryForkPointAvailable?.(point) === false)
                                        throw new AcpForkPreDispatchError('ACP_FORK_POINT_UNSUPPORTED');
                                    if (current === undefined ||
                                        (current.identity ?? current) !== parentOwner ||
                                        current.seq !== parentSeq ||
                                        current.facts.turnOpen ||
                                        self.canonicalCwd(current.workingDirectory) !== parentBinding.canonicalCwd ||
                                        self.models.generationOfSnapshot(snapshotProfile(self.readConfig()))?.id !== generation.id)
                                        throw new AcpForkPreDispatchError('ACP_FORK_PRECONDITION_FAILED');
                                };
                                try {
                                    await runtime.fork(parentBinding.agentSessionId, options.signal, { agent: parentBinding.agent, protocolVersion: parentBinding.protocolVersion }, async () => {
                                        const latest = await durableSidecar.readLatestBinding(parentSessionId);
                                        const recovery = await durableSidecar.readRecoveryState(parentSessionId);
                                        if (latest?.status !== 'ok' ||
                                            acpCanonicalHash16(latest.binding) !== acpCanonicalHash16(parentBinding) ||
                                            (recovery !== undefined && recovery.kind !== 'healthy') ||
                                            (await durableSidecar.hasUncertainDispatch(parentSessionId)) ||
                                            !isExactForkCut(session, parentSessionId, latest.binding))
                                            throw new AcpForkPreDispatchError('ACP_FORK_PRECONDITION_FAILED');
                                        assertParentUnchanged();
                                        await durableSidecar.writeRecoveryState({
                                            dshSessionId: sessionKey,
                                            kind: 'outcome-unknown',
                                            cause: 'fork-intent',
                                            detail: 'ACP session/fork was dispatched; its child binding is not durable yet',
                                            provider: options.provider,
                                            acpSessionId: parentBinding.agentSessionId,
                                            generation: parentBinding.generation,
                                            updatedAt: Date.now(),
                                        });
                                        intentWritten = true;
                                    }, assertParentUnchanged, point, async (messageId) => {
                                        assertParentUnchanged();
                                        const source = self.runtimeForSession(parentSessionId);
                                        if (!source || source.idleNativeProcessExited)
                                            return undefined;
                                        if (!source.readCodexForkPrefix || self.runtimeOwners.get(source) !== parentOwner)
                                            throw new AcpForkPreDispatchError('ACP_FORK_POINT_UNSUPPORTED');
                                        return source.readCodexForkPrefix(parentBinding.agentSessionId, messageId, options.signal);
                                    });
                                    forked = true;
                                    forkOutcome = 'inherited';
                                    forkReason = 'inherited';
                                }
                                catch (error) {
                                    if (intentWritten && error instanceof AcpForkPreDispatchError) {
                                        try {
                                            await durableSidecar.writeRecoveryState({
                                                dshSessionId: sessionKey,
                                                kind: 'healthy',
                                                cause: 'fork-not-dispatched',
                                                detail: 'The source changed before dispatch; no remote fork was sent.',
                                                updatedAt: Date.now(),
                                            });
                                        }
                                        catch (cleanupError) {
                                            await self.releaseRuntime(runtimeKey, runtime);
                                            throw LlmError.fromFailure({
                                                message: 'The undispatched fork intent could not be cleared; retry recovery before continuing.',
                                                code: 'ACP_FORK_INTENT_FAILED',
                                            }, { cause: cleanupError });
                                        }
                                    }
                                    if (error instanceof AcpForkPreDispatchError && error.code === 'ACP_FORK_UNSUPPORTED') {
                                        forkReason = 'agent-does-not-advertise-fork';
                                    }
                                    else if (error instanceof AcpForkPreDispatchError && error.code === 'ACP_FORK_POINT_UNSUPPORTED') {
                                        forkReason = 'agent-does-not-advertise-historical-fork';
                                    }
                                    else if (error instanceof AcpForkPreDispatchError &&
                                        error.code === 'ACP_FORK_PRECONDITION_FAILED') {
                                        forkReason = 'parent-binding-mismatch';
                                    }
                                    else if (error instanceof AcpForkPreDispatchError && error.code === 'ACP_FORK_INTENT_FAILED') {
                                        await self.releaseRuntime(runtimeKey, runtime);
                                        throw LlmError.fromFailure({
                                            message: 'ACP fork intent could not be persisted; no remote fork was sent',
                                            code: 'ACP_FORK_INTENT_FAILED',
                                        }, { cause: error });
                                    }
                                    else {
                                        await self.releaseRuntime(runtimeKey, runtime);
                                        if (error instanceof AcpForkHistoryUnverifiedError) {
                                            // The remote child exists, but its context was never bound or prompted. Do not retry fork automatically.
                                            await self.recovery.block(sessionKey, {
                                                kind: 'reconciliation-required',
                                                cause: 'fork-intent',
                                                detail: 'The forked Agent session did not confirm the selected history.',
                                            }, {
                                                provider: parentBinding.provider,
                                                generation: parentBinding.generation,
                                            }, 'ACP_FORK_UNAVAILABLE', inheritedForkMessage(hostLocale(self.hostRoot), 'agent-does-not-advertise-historical-fork', session?.header?.origin));
                                        }
                                        const detail = `ACP session/fork outcome is unknown: ${error instanceof Error ? error.message : String(error)}`;
                                        await self.recovery.block(sessionKey, { kind: 'outcome-unknown', cause: 'load-failed', detail }, parentBinding, 'ACP_FORK_FAILED');
                                    }
                                }
                            }
                        }
                        if (!forked)
                            forkOutcome = 'blank';
                    }
                    if (!forceBlank && !forked && session?.header?.isSeeded === true && session.inheritedEventCount !== 0) {
                        await self.releaseRuntime(runtimeKey, runtime);
                        const delegated = session.header.origin === 'subagent';
                        throw LlmError.fromFailure({
                            message: inheritedForkMessage(hostLocale(self.hostRoot), forkReason, session.header.origin),
                            code: delegated ? 'ACP_DELEGATED_FORK_UNAVAILABLE' : 'ACP_FORK_UNAVAILABLE',
                        });
                    }
                    // A fork inherits Agent memory but no file versions from its parent.
                    if (session)
                        beginFileSession(session.identity ?? session, forked);
                    // Runtime startup has no prompt side effect; do it before the WAL so a
                    // missing executable/login/session creation does not poison recovery.
                    if (!forked) {
                        try {
                            await runtime.start(options.signal);
                        }
                        catch (error) {
                            // Session setup (including MCP capability validation) failed
                            // before session/new. Reclaim the initialized connection so an
                            // unsupported transport cannot strand a process/runtime entry.
                            await self.releaseRuntime(runtimeKey, runtime);
                            throw error;
                        }
                    }
                    if (self.sidecar !== undefined) {
                        const agent = runtime.agentInfo;
                        const dshHead = Math.max((session?.seq ?? 0) - 1, admissionProof?.startSeq ?? 0);
                        const bindingData = {
                            provider: options.provider,
                            agentSessionId: runtime.acpSessionId ??
                                (() => {
                                    throw LlmError.fromFailure({
                                        message: 'ACP runtime did not return a session id',
                                        code: 'ACP_SESSION_UNAVAILABLE',
                                    });
                                })(),
                            profileId: self.profileId,
                            canonicalCwd,
                            launchFingerprint: currentFingerprint,
                            ...(session?.transferLocation && { workspaceId: session.transferLocation.workspaceId }),
                            executionHost: self.executionHost(),
                            agent: {
                                ...(agent?.name === undefined ? {} : { name: agent.name }),
                                ...(agent?.version === undefined ? {} : { version: agent.version }),
                            },
                            protocolVersion: runtime.protocolVersion ?? 1,
                            capabilityHash: acpCanonicalHash16(runtime.agentCapabilities ?? {}),
                            configHash: acpCanonicalHash16({
                                profileId: self.profileId,
                                command: profile.command,
                                args: profile.args,
                                envKeys: Object.keys(profile.env).sort(),
                            }),
                            generation: self.nextGenerations.get(sessionKey) ?? (forceBlank ? (persistedRecovery?.generation ?? 1) : 1),
                            bindingEpoch: self.nextGenerations.get(sessionKey) ??
                                (forceBlank && priorBindingForRebind?.status === 'ok'
                                    ? (priorBindingForRebind.binding.bindingEpoch ?? priorBindingForRebind.binding.generation) + 1
                                    : 1),
                            committedPromptOrdinal: 0,
                            historyBaseSeq: forked && forkParentBinding !== undefined
                                ? forkParentBinding.historyBaseSeq
                                : forceBlank && priorBindingForRebind?.status === 'ok'
                                    ? priorBindingForRebind.binding.dshCommittedSeq
                                    : (admissionProof?.startSeq ?? 0),
                            establishedAt: Date.now(),
                            dshCommittedSeq: forceBlank && priorBindingForRebind?.status === 'ok'
                                ? Math.max(priorBindingForRebind.binding.dshCommittedSeq, dshHead)
                                : dshHead,
                        };
                        try {
                            await self.sidecar.append(sessionKey, { kind: 'binding', data: bindingData });
                            self.runtimeBindings.set(runtime, bindingData);
                            bindingForModeRestore = bindingData;
                            if (forkOutcome !== undefined && forkReason !== undefined) {
                                await self.sidecar.append(sessionKey, {
                                    kind: 'session-fork',
                                    data: {
                                        outcome: forkOutcome,
                                        reason: forkReason,
                                        ...(forkParentSessionId === undefined ? {} : { parentSessionId: forkParentSessionId }),
                                        ...(forkParentAgentSessionId === undefined
                                            ? {}
                                            : { parentAgentSessionId: forkParentAgentSessionId }),
                                        ...(forked ? { agentSessionId: bindingData.agentSessionId } : {}),
                                    },
                                });
                            }
                            await self.sidecar.writeRecoveryState({
                                dshSessionId: sessionKey,
                                kind: 'healthy',
                                provider: options.provider,
                                acpSessionId: bindingData.agentSessionId,
                                generation: bindingData.generation,
                                updatedAt: Date.now(),
                            });
                            self.nextGenerations.delete(sessionKey);
                        }
                        catch (error) {
                            await self.releaseRuntime(runtimeKey, runtime);
                            throw LlmError.fromFailure({
                                message: `ACP binding could not be persisted; no prompt was sent (${error instanceof Error ? error.message : String(error)})`,
                                code: 'ACP_BINDING_PERSIST_FAILED',
                            });
                        }
                    }
                }
                // ACP configuration is session-scoped. Reconcile the stock DSH request
                // only after setup/restore has established the session, but before the
                // dispatch WAL: a rejected or unconfirmed change must cause zero WAL and
                // zero prompt, never a silent request with a different model/effort.
                const restoreSavedMode = !pendingFirstOptions && self.sessionControls.needsModeRestore(sessionKey, bindingForModeRestore);
                let managedDispatch;
                let verifyDispatchModel;
                let verifyFirstOptions;
                let verifyMemberMode;
                try {
                    if (!managedRoute) {
                        const bound = self.runtimeBindings.get(runtime);
                        if (verifiedNamed) {
                            if (!bound ||
                                bound.agentSessionId !== runtime.acpSessionId ||
                                !sameSwitchableAgent(bound.agent.name, runtime.agentInfo?.name, profile))
                                throw managedModelUnavailable();
                            const key = modeIntentBindingKey(bound);
                            const ordinal = bound.committedPromptOrdinal;
                            const mismatch = ordinal > 0 && acpModelConfigOption(runtime.configOptions)?.currentValue !== selection.value;
                            if (mismatch) {
                                needsModelConfirmation = confirmedSwitch?.kind === 'continuation';
                                if (!confirmedSwitch?.matches(session?.identity ?? session, admissionProof, key, options))
                                    throw managedModelUnavailable();
                                if (needsModelConfirmation &&
                                    !(confirmedRetry
                                        ? confirmedRetry(key, ordinal) && !(await durableSidecar.hasUncertainDispatch(sessionKey))
                                        : await lastConfirmedBindingModel(durableSidecar, sessionKey, bound, selection.value)))
                                    throw managedModelUnavailable();
                            }
                            if (confirmedRetry && !confirmedRetry(key, ordinal)) {
                                needsModelConfirmation = true;
                                throw managedModelUnavailable();
                            }
                        }
                        try {
                            await convergeConfig(runtime, options);
                        }
                        finally {
                            // A later effort or attachment rejection does not invalidate an acknowledged model.
                            if (selection.kind === 'declared-model' &&
                                acpModelConfigOption(runtime.configOptions)?.currentValue === selection.value)
                                needsModelConfirmation = false;
                        }
                        if (selection.kind === 'declared-model' && 'configOptions' in runtime) {
                            const sessionId = runtime.acpSessionId;
                            verifyDispatchModel = () => {
                                if (runtime.acpSessionId !== sessionId ||
                                    self.runtimeBindings.get(runtime) !== bound ||
                                    (confirmedRetry &&
                                        (!bound || !confirmedRetry(modeIntentBindingKey(bound), bound.committedPromptOrdinal))) ||
                                    acpModelConfigOption(runtime.configOptions)?.currentValue !== selection.value)
                                    throw new AcpPromptNotDispatchedError();
                            };
                            if (verifiedNamed && bound)
                                managedDispatch = { binding: bound, target: selection.value, verify: verifyDispatchModel };
                        }
                    }
                    await self.sessionControls.applyMemberMode(sessionKey, runtime);
                    if (restoreSavedMode) {
                        // A mode is restored only after the same-bound session was loaded.
                        // If it disappeared from the Agent's supported choices, keep the
                        // live controls available and send no prompt under a different mode.
                        retainHealthyRuntimeAfterNotDispatched = true;
                        if (!(await self.sessionControls.restoreConfirmedUserMode(sessionKey, runtime, bindingForModeRestore)))
                            throw memberModeError(hostLocale(self.hostRoot), 'restoreUnsupported');
                    }
                    if (managedRoute) {
                        managedDispatch = await verifyManagedDispatch({
                            sidecar: durableSidecar,
                            sessionId: sessionKey,
                            profile,
                            runtime,
                            bindingOf: (peer) => self.runtimeBindings.get(peer),
                            eligible: () => session?.managedModelRoute?.(options.provider) === true,
                            apply: (target) => convergeConfig(runtime, { ...options, model: acpDeclaredModelRoute(target) }),
                            changed: () => self.controlsChanged?.(sessionKey),
                        });
                        verifyDispatchModel = managedDispatch.verify;
                    }
                    if (pendingFirstOptions) {
                        retainHealthyRuntimeAfterNotDispatched = true;
                        if (bindingForModeRestore?.provider !== options.provider ||
                            bindingForModeRestore.agentSessionId !== runtime.acpSessionId ||
                            bindingForModeRestore.committedPromptOrdinal !== 0 ||
                            !session?.firstTurnAcpRoute?.(options.provider))
                            throw preselectionUnavailable();
                        const verify = await confirmFirstTurnOptions(runtime, pendingFirstOptions, generation.id, options.signal);
                        const confirmedBinding = bindingForModeRestore;
                        verifyFirstOptions = () => {
                            try {
                                if (runtime.acpSessionId !== confirmedBinding.agentSessionId ||
                                    session?.facts.preselectionRevision !== selectionRevision ||
                                    !session?.firstTurnAcpRoute?.(options.provider))
                                    throw preselectionUnavailable();
                                verify();
                                self.sessionControls.rememberFirstTurnMode(sessionKey, runtime, pendingFirstOptions.choices, confirmedBinding);
                            }
                            catch {
                                throw new AcpPromptNotDispatchedError(options.signal?.aborted === true, 'agent-settings');
                            }
                        };
                    }
                    if (!forceBlank &&
                        bindingForModeRestore?.committedPromptOrdinal === 0 &&
                        session?.header?.origin === 'subagent') {
                        verifyMemberMode = await self.confirmDelegatedMemberMode(sessionKey, session, generation.id, runtime, bindingForModeRestore, () => {
                            retainHealthyRuntimeAfterNotDispatched = true;
                        }, options.signal);
                    }
                    if (self.satWorkflows?.pending.has(session?.identity)) {
                        try {
                            await self.satWorkflows.apply(session, runtime, admissionProof?.turn, options.signal);
                        } finally {
                            self.controlsChanged?.(sessionKey);
                        }
                    }
                    await self.persistRuntimeSnapshot(sessionKey, runtime);
                }
                catch (error) {
                    await recordUnsentModelInput();
                    if (!restoreSavedMode && !retainHealthyRuntimeAfterNotDispatched)
                        await self.releaseRuntime(runtimeKey, runtime);
                    if (needsModelConfirmation && error instanceof LlmError && error.code === 'ACP_MODEL_SWITCH_UNAVAILABLE')
                        throw LlmError.fromFailure({
                            code: error.code,
                            message: hostLocale(self.hostRoot)?.startsWith('zh')
                                ? '无法确认原会话的模型，消息未发送。'
                                : 'Could not verify the original model. Message not sent.',
                        }, { cause: error });
                    if (error instanceof LlmError)
                        throw error;
                    throw LlmError.fromFailure({
                        message: `ACP session configuration could not be applied: ${error instanceof Error ? error.message : String(error)}`,
                        code: 'ACP_CONFIG_SYNC_FAILED',
                    }, { cause: error });
                }
                if (managedDispatch) {
                    // Keep the verified session and its model choices available when only
                    // the attachment is unsupported. The original input is still unsent.
                    try {
                        assertManagedModelImageInput(managedDispatch.binding, profile, managedDispatch.target, runtime.agentCapabilities?.promptCapabilities?.image, prompt);
                    }
                    catch (error) {
                        retainHealthyRuntimeAfterNotDispatched = true;
                        await recordUnsentModelInput();
                        throw error;
                    }
                }
                const bindingSettlementTarget = await self.settlementSink.readBindingSettlementTarget(sessionKey);
                const imFence = hasIm && interruptedDispatchKey ? persistedRecovery?.imDisconnect : undefined;
                const verifyImContinuation = () => {
                    if (imFence && !imProof?.(imFence))
                        throw new AcpPromptNotDispatchedError(options.signal?.aborted === true);
                };
                if (references)
                    await references.checkAudience(options.signal);
                verifyTransferLocation();
                verifyHistoryTarget?.();
                verifyImContinuation();
                if (reconnectLifetime) {
                    reconnectSignal().throwIfAborted();
                    reconnectLifetime.dispose();
                    reconnectLifetime = undefined;
                }
                try {
                    await self.ledger.begin({
                        key: dispatchKey,
                        dshSessionId: sessionKey,
                        provider: options.provider,
                        model: options.model,
                        createdAt: Date.now(),
                        ...(admissionProof === undefined
                            ? {}
                            : {
                                provenance: {
                                    ...admissionProof,
                                    ...(verifyHistoryTarget &&
                                        bindingForModeRestore && {
                                        historyBindingKey: acpCanonicalHash16(modeIntentBindingKey(bindingForModeRestore)),
                                    }),
                                    ...(managedDispatch ? { confirmedAgentModel: managedDispatch.target } : {}),
                                },
                            }),
                    }, interruptedDispatchKey);
                }
                catch (error) {
                    if (interruptedDispatchKey !== undefined || verifyHistoryTarget) {
                        // A competing recovery action may already own the new state.
                        throw LlmError.fromFailure({
                            message: 'The ACP recovery state changed before the new message was sent.',
                            code: 'ACP_RECOVERY_REQUIRED',
                        }, { cause: error });
                    }
                    // A duplicate/uncertain durable dispatch is a host recovery fact, not
                    // a generic provider exception. Persist a stable gate before exposing
                    // the error; most importantly, do not cross into ACP prompt.
                    try {
                        await self.sidecar.writeRecoveryState({
                            dshSessionId: sessionKey,
                            kind: 'outcome-unknown',
                            cause: 'load-failed',
                            detail: `ACP dispatch was not started because its durable guard rejected the request: ${error instanceof Error ? error.message : String(error)}`,
                            provider: options.provider,
                            ...(runtime.acpSessionId === undefined ? {} : { acpSessionId: runtime.acpSessionId }),
                            updatedAt: Date.now(),
                        });
                    }
                    catch {
                        /* original durable ledger error remains the primary cause */
                    }
                    await self.releaseRuntime(runtimeKey, runtime);
                    throw LlmError.fromFailure({
                        message: hostLocale(self.hostRoot)?.startsWith('zh')
                            ? '这条消息尚未发送。请先核对上次操作的结果和会话恢复状态，再继续。'
                            : 'This message was not sent. Check the previous action and session recovery status before continuing.',
                        code: 'ACP_RECOVERY_REQUIRED',
                    });
                }
                const terminalSettlement = terminalBindingSettlement({
                    sessionKey,
                    dispatchKey,
                    session,
                    bindingSettlementTarget,
                    runtime,
                    captureSnapshot: () => runtimeControlsSnapshot(runtime, self.launchIdentity(profile)),
                    log: self.log,
                    consumeFirstTurn: () => {
                        if (firstTurnDraft) {
                            const current = session?.facts;
                            if (current?.firstTurnOptions && current.preselectionRevision === selectionRevision)
                                session?.writeFirstTurnOptions?.({ ...firstTurnDraft, choices: [], consumed: true });
                        }
                    },
                    schedule: (task) => self.continuity.settlements.settle(sessionKey, dispatchKey, task, self, () => self.controlsChanged?.(sessionKey), self.settlementSink, self.profileId),
                });
                const queue = [];
                let currentAnchor = admissionProof?.anchorMessageId ?? `prompt:${dispatchKey}`;
                let activityIndexOffset = 0;
                const profileKind = effectiveRuntimeOf(self.profileId, profile) ?? self.profileId;
                const turnLocale = () => {
                    try {
                        return self.resolveQuestions?.(sessionKey)?.locale ?? hostLocale(self.hostRoot);
                    }
                    catch {
                        // An unavailable presentation service must not change a settled prompt outcome.
                        return hostLocale(self.hostRoot);
                    }
                };
                let wake;
                let done = false;
                let failure;
                let cancelledRuntimeRetirement;
                let visibleContentEmitted = false;
                const verification = profileKind === 'antigravity' &&
                    runtime.agentInfo?.name === 'Antigravity ACP Server' &&
                    !prompt.some((block) => block.type === 'text' && block.text.includes('Verification Required'))
                    ? antigravityVerificationNotice()
                    : undefined;
                const blockedReasons = new Set();
                // ACP has no final-vs-progress text marker. For the observed Devin
                // preamble-only failure, retain ordering evidence rather than guessing
                // from prose. A late terminal patch must not invalidate a reply sent
                // after the tool was first observed.
                let responseObservationSeq = 0;
                const lastVisibleResponseByAnchor = new Map();
                const deliveredHostConclusionByAnchor = new Map();
                const noteVisibleResponse = (observation) => {
                    visibleContentEmitted = true;
                    lastVisibleResponseByAnchor.set(observation.anchor, observation.seq);
                };
                const pushChunk = (chunk) => {
                    queue.push(chunk);
                    wake?.();
                    wake = undefined;
                };
                const reply = new ReplySegments(contentOffset, pushChunk);
                let usageClock;
                const emitAgentContent = async (content, observation, messageId) => {
                    verification?.observe(content);
                    if (profileKind === 'codex' && runtime.agentInfo?.name === '@agentclientprotocol/codex-acp') {
                        usageClock =
                            content.type === 'text'
                                ? { anchor: observation.anchor, clock: codexUsageRetryClock(content.text) }
                                : undefined;
                    }
                    if (content.type === 'text') {
                        // DSH treats whitespace-only assistant content as non-visible. Keep
                        // the same terminal-response rule here so formatting whitespace
                        // cannot mask ACP_NO_VISIBLE_RESPONSE.
                        if (content.text.trim().length > 0)
                            noteVisibleResponse(observation);
                        reply.text(content.text, messageId);
                        return;
                    }
                    if (content.type === 'image' && self.attachments?.saveImages !== undefined) {
                        try {
                            const [attachment] = await admitEncodedImages(self.attachments, [
                                {
                                    mediaType: content.mimeType,
                                    data: content.data,
                                },
                            ]);
                            if (attachment === undefined)
                                throw new Error('attachment store returned no image reference');
                            reply.image(attachment);
                            noteVisibleResponse(observation);
                            return;
                        }
                        catch {
                            // Invalid/unsupported image bytes and storage failures remain
                            // visible without exposing the raw base64 payload.
                        }
                    }
                    reply.fallback(content);
                    noteVisibleResponse(observation);
                };
                const writeUnsupportedChunkAudit = async () => {
                    const data = reply.degradation;
                    if (data === undefined || self.sidecar === undefined)
                        return;
                    try {
                        await self.sidecar.append(sessionKey, { kind: 'degradation', data });
                    }
                    catch {
                        /* best effort: audit failure never changes the prompt outcome */
                    }
                };
                // Attachment admission is asynchronous while ACP notifications are not.
                // Serialize all assistant chunks through one tail so text/image/text
                // cannot be reordered by image validation or storage latency.
                let contentDeliveryTail = Promise.resolve();
                const scheduleContent = (task) => {
                    contentDeliveryTail = contentDeliveryTail.then(async () => {
                        await task();
                    });
                };
                const managedTurn = managedDispatch
                    ? new ManagedModelTurnObservation(managedDispatch.target, managedDispatch.binding.agentSessionId)
                    : undefined;
                const activities = turnActivities({
                    sessionId: sessionKey,
                    profileId: self.profileId,
                    profile,
                    profileKind,
                    runtime,
                    storage: durableSidecar,
                    terminalOutcomes: self.terminalOutcomes.get(runtime),
                    managedTurn,
                    signal: options.signal,
                    session,
                    reply,
                    scheduleContent,
                    emitAgentContent,
                    owner: () => ({ anchor: currentAnchor, offset: activityIndexOffset }),
                    observe: () => ({ anchor: currentAnchor, seq: ++responseObservationSeq }),
                });
                stopWatchingTerminalOutcomes = activities.stopWatchingTerminalOutcomes;
                // Interrupt only the ACP execution. The native turn remains alive and
                // owns the queued message, its pre-step hooks, and its eventual commit.
                // No second prompt may cross the wire before the first one settles.
                const inputAbort = new AbortController();
                const directoryAbort = new AbortController();
                const hostBodySignal = options.signal === undefined ? inputAbort.signal : AbortSignal.any([options.signal, inputAbort.signal]);
                const promptSignal = AbortSignal.any([hostBodySignal, directoryAbort.signal]);
                const terminalSettlementWait = self.sessionOperationLifetime(sessionKey, session === undefined ? undefined : (session.identity ?? session), options.signal);
                terminalSettlementLifetime = terminalSettlementWait.dispose;
                const terminalSettlementClose = new AbortController();
                const terminalSettlementSignal = AbortSignal.any([
                    terminalSettlementWait.signal,
                    terminalSettlementClose.signal,
                ]);
                let interruptedForInput = false;
                let changedWorkingDirectory;
                let remoteSettled = false;
                let steeringInstructionsPending = false;
                let hostInstructionOutcome = 'pending';
                const updateDeliveredHostInstructions = () => {
                    if (hostInstructionOutcome === 'succeeded' &&
                        !steeringInstructionsPending &&
                        !promptSignal.aborted &&
                        !satCommand && promptSystem !== undefined)
                        self.deliveredHostInstructions.set(runtime, promptSystem);
                    else
                        self.deliveredHostInstructions.delete(runtime);
                };
                let teammateReportEligible = true;
                let teammateReportConfirmed = false;
                let turnConclusionEligible = true;
                let turnConclusionConfirmed = false;
                let successfulToolResultEligible = true;
                let successfulToolResultConfirmed = false;
                handoff.cancel = () => {
                    inputAbort.abort(new Error('ACP stream consumer ended'));
                };
                const settlementAbandonReason = new DOMException('ACP stream consumer ended', 'AbortError');
                handoff.abandon = () => {
                    terminalSettlementClose.abort(settlementAbandonReason);
                };
                const watchInput = () => session?.watchSteering?.(() => {
                    if (remoteSettled || promptSignal.aborted)
                        return;
                    if (runtime.canSteer === true && runtime.steer !== undefined) {
                        handoff.request();
                        return;
                    }
                    interruptedForInput = true;
                    inputAbort.abort(new Error('ACP interrupted for pending DSH input'));
                });
                let stopWatchingInput = watchInput();
                const stopWatchingDirectory = session?.watchWorkingDirectory?.((cwd) => {
                    const changed = self.canonicalCwd(cwd);
                    changedWorkingDirectory = changed === canonicalCwd ? undefined : changed;
                    if (changed === canonicalCwd)
                        return;
                    interruptedForInput = true;
                    // A new cwd is never ordinary steering into the old Agent process.
                    // The native notice remains queued while cancellation settles.
                    if (!remoteSettled && !promptSignal.aborted)
                        directoryAbort.abort(new Error('ACP interrupted for a working-directory handoff'));
                });
                const reviewModel = () => acpModelConfigOption(runtime.configOptions)?.currentValue;
                const taskInput = (inputs) => approvalReviewInput(inputs, reviewModel, () => self.approvalReview?.enabled
                    ? self.reviewIntents?.capture(sessionKey, session?.identity ?? session, inputs)
                    : undefined);
                let reviewInput = taskInput(messages);
                handoff.resume = async (nextOptions) => {
                    let nextProof;
                    let nextMessages;
                    let steeringReferences;
                    let nextPrompt;
                    let nextSystem;
                    try {
                        nextMessages = admitCurrentStep(nextOptions, session, (proof) => {
                            nextProof = proof;
                        });
                        if (nextProof?.turn !== admissionProof?.turn)
                            return false;
                        steeringReferences = admitAcpInput(self.hostRoot, sessionKey, nextMessages);
                        const modelContextSnapshots = session?.currentModelContextSnapshots?.();
                        nextSystem = hostSystemPrompt(nextOptions);
                        nextPrompt = await prepareAcpPrompt(nextMessages, {
                            ...(promptSystem === nextSystem ? {} : { system: nextSystem }),
                            ...(modelContextSnapshots === undefined ? {} : { modelContextSnapshots }),
                            skillRoute: skillRouteForTools(nextOptions.tools),
                            imageEnabled: runtime.agentCapabilities?.promptCapabilities?.image === true,
                            ...(self.attachments === undefined ? {} : { attachments: self.attachments }),
                            signal: promptSignal,
                        });
                        if (remoteSettled || runtime.canSteer !== true || runtime.steer === undefined)
                            return false;
                        // Finish notifications already admitted before the steering request.
                        // Agents may emit new tools before acknowledging injection, so the
                        // request boundary, rather than its response, owns their projection.
                        await contentDeliveryTail;
                        if (steeringReferences && !remoteSettled)
                            await steeringReferences.checkAudience(nextOptions.signal);
                        if (remoteSettled)
                            return false;
                    }
                    catch (error) {
                        throw new SteeringFailure(error, false);
                    }
                    let restoreProjection;
                    let missingDirectory;
                    const applyProjectionAtDispatch = () => {
                        if (steeringReferences && !steeringReferences.actorsAllowed())
                            throw new AcpPromptNotDispatchedError();
                        missingDirectory = self.unavailableLocalWorkingDirectory(runtimeCwd);
                        if (missingDirectory)
                            throw missingDirectory;
                        verifyDispatchModel?.();
                        if (managedDispatch) {
                            assertManagedModelImageInput(managedDispatch.binding, profile, managedDispatch.target, runtime.agentCapabilities?.promptCapabilities?.image, nextPrompt.content);
                        }
                        // The original prompt can still report completed tools while the
                        // connection waits to dispatch steering. Save its facts here.
                        const previousAnchor = currentAnchor;
                        const previousReviewInput = reviewInput;
                        const previousOffset = activityIndexOffset;
                        const previousReportEligible = teammateReportEligible;
                        const previousReportConfirmed = teammateReportConfirmed;
                        const previousTurnConclusionEligible = turnConclusionEligible;
                        const previousTurnConclusionConfirmed = turnConclusionConfirmed;
                        const previousSuccessfulToolResultEligible = successfulToolResultEligible;
                        const previousSuccessfulToolResultConfirmed = successfulToolResultConfirmed;
                        const previousRemoteCancellationHook = remoteCancellationHook;
                        const previousSystem = promptSystem;
                        const restoreSegment = reply.holdSteeringBoundary();
                        restoreProjection = () => {
                            promptSystem = previousSystem;
                            steeringInstructionsPending = false;
                            updateDeliveredHostInstructions();
                            remoteCancellationHook = previousRemoteCancellationHook;
                            currentAnchor = previousAnchor;
                            reviewInput = previousReviewInput;
                            activityIndexOffset = previousOffset;
                            teammateReportEligible = previousReportEligible;
                            teammateReportConfirmed = previousReportConfirmed;
                            turnConclusionEligible = previousTurnConclusionEligible;
                            turnConclusionConfirmed = previousTurnConclusionConfirmed;
                            successfulToolResultEligible = previousSuccessfulToolResultEligible;
                            successfulToolResultConfirmed = previousSuccessfulToolResultConfirmed;
                            restoreSegment();
                        };
                        // Dispatch owns output projection, but only the ACK establishes
                        // whether the Agent accepted these replacement instructions.
                        steeringInstructionsPending = true;
                        self.deliveredHostInstructions.delete(runtime);
                        remoteCancellationHook = captureRemoteCancellationHook(nextProof);
                        currentAnchor = nextProof.anchorMessageId;
                        reviewInput = taskInput(nextMessages);
                        // A pending pull may contain the old segment's final text. It will
                        // occupy a block in the next native reply before injected output.
                        activityIndexOffset = Math.min(reply.position, handoff.pendingIndex ?? reply.position, ...queue.flatMap((chunk) => ('index' in chunk ? [chunk.index] : [])));
                        teammateReportEligible = false;
                        teammateReportConfirmed = false;
                        turnConclusionEligible = false;
                        turnConclusionConfirmed = false;
                        successfulToolResultEligible = false;
                        successfulToolResultConfirmed = false;
                    };
                    let result;
                    try {
                        result = await runtime.steer(nextPrompt.content, applyProjectionAtDispatch, nextPrompt.projection);
                    }
                    catch (error) {
                        // From the point the RPC is invoked, rejection no longer proves
                        // whether the Agent accepted the injected prompt. Only the concrete
                        // connection marker can prove it failed before SDK dispatch.
                        const remoteRequestSent = !(error instanceof AcpSteeringRequestError) || error.remoteRequestSent;
                        if (!remoteRequestSent)
                            restoreProjection?.();
                        else {
                            hostInstructionOutcome = 'failed';
                            updateDeliveredHostInstructions();
                        }
                        throw new SteeringFailure(missingDirectory ?? error, remoteRequestSent);
                    }
                    if (result === 'injected' && restoreProjection === undefined) {
                        hostInstructionOutcome = 'failed';
                        updateDeliveredHostInstructions();
                        throw new SteeringFailure(new Error('ACP steering runtime did not confirm its dispatch boundary'), true);
                    }
                    if (result !== 'injected') {
                        restoreProjection?.();
                        return false;
                    }
                    promptSystem = nextSystem;
                    steeringInstructionsPending = false;
                    // The old prompt may have completed while this ACK was in flight.
                    // Its settlement never waits for the steering response.
                    updateDeliveredHostInstructions();
                    // A racing later insertion gets its own native admission boundary.
                    stopWatchingInput?.();
                    stopWatchingInput = watchInput();
                    return true;
                };
                // This callback is host-owned evidence from a completed native send_message.
                // Steering a newly admitted request disables the evidence for this prompt.
                const noteDeliveredHostConclusion = () => {
                    // Callback signatures carry no anchor. Only the original admitted
                    // anchor, before steering disables eligibility, is provable here.
                    if (admissionProof?.anchorMessageId === currentAnchor)
                        deliveredHostConclusionByAnchor.set(currentAnchor, ++responseObservationSeq);
                };
                // Some CLIs clear their connection state as soon as the process exits.
                const originalBinding = self.runtimeBindings.get(runtime);
                const canRestoreOriginal = originalBinding !== undefined &&
                    originalBinding.agentSessionId === runtime.acpSessionId &&
                    (runtime.agentCapabilities?.loadSession === true ||
                        runtime.agentCapabilities?.sessionCapabilities?.resume != null);
                let blockedMember;
                const onDelegationBlocked = (reason) => {
                    if (remoteSettled || promptSignal.aborted)
                        return;
                    if (blockedReasons.size < 3)
                        blockedReasons.add(reason);
                    else if (!blockedReasons.has(reason))
                        blockedReasons.add(permissionCopy(blockedMember?.locale).unattendedMore);
                };
                try {
                    blockedMember = self.resolveQuestions?.(sessionKey);
                    stopWatchingNativeBlocks = blockedMember?.observeNativeBlocks?.(onDelegationBlocked);
                }
                catch {
                    // Foreground dispatch can proceed while optional Host presentation services are unavailable.
                }
                if (satCommand && historyNotice) throw Object.assign(new AcpPromptNotDispatchedError(), { message: '请先完成会话交接再发送内核命令。' });
                const promptResult = (satCommand ? commandPrompt : runtime.prompt).call(runtime,prompt, activities.onUpdate, promptSignal, () => {
                    if (teammateReportEligible) {
                        teammateReportConfirmed = true;
                        noteDeliveredHostConclusion();
                    }
                }, () => {
                    if (turnConclusionEligible) {
                        turnConclusionConfirmed = true;
                        noteDeliveredHostConclusion();
                    }
                }, () => {
                    if (successfulToolResultEligible) {
                        successfulToolResultConfirmed = true;
                    }
                }, {
                    onDelegationBlocked,
                    onReviewReply: activities.reviewReply,
                    ...(approvalActor(self.profileId, profile) !== undefined ? { reviewInput: () => reviewInput } : {}),
                    satCommand,
                    projection: validatedPrompt.projection,
                    hostBodySignal,
                    ...(references && {
                        recheckAccess: async (signal) => {
                            try {
                                await references.checkAudience(signal);
                            }
                            catch (error) {
                                // The dispatch ledger is armed by now. Retire exactly this unsent request.
                                throw new AcpPromptNotDispatchedError(signal.aborted, error instanceof LlmError && error.code === 'ACP_SESSION_REFERENCE_DENIED'
                                    ? { message: error.message }
                                    : undefined);
                            }
                        },
                    }),
                    ...(self.executionHost() === 'local' ||
                        references ||
                        verifyDispatchModel ||
                        verifyFirstOptions ||
                        verifyMemberMode ||
                        imFence ||
                        launchScopes.length ||
                        transferring ||
                        verifiedLaunch ||
                        verifyHistoryTarget
                        ? {
                            beforeDispatch: () => {
                                if (references && !references.actorsAllowed())
                                    throw new AcpPromptNotDispatchedError();
                                self.assertLocalWorkingDirectory(runtimeCwd, true);
                                if (verifiedLaunch) {
                                    const latest = self.readConfig();
                                    if (!latest ||
                                        !acpLaunchFingerprintsCompatible(verifiedLaunch.launchFingerprint, self.launchFingerprint(latest)))
                                        throw new AcpPromptNotDispatchedError(false, 'agent-settings');
                                }
                                verifyHistoryTarget?.();
                                verifyTransferLocation(true);
                                verifyImContinuation();
                                verifyDispatchModel?.();
                                verifyFirstOptions?.();
                                try {
                                    verifyMemberMode?.();
                                }
                                catch {
                                    throw new AcpPromptNotDispatchedError(options.signal?.aborted === true, 'agent-settings');
                                }
                            },
                        }
                        : {}),
                });
                self.controlsChanged?.(sessionKey);
                const waitForKnownTerminalSettlement = async () => {
                    try {
                        await self.continuity.settlements.wait(sessionKey, terminalSettlementSignal);
                        if (terminalSettlementSignal.aborted)
                            throw abortReason(terminalSettlementSignal);
                    }
                    catch (error) {
                        // Record only an error proven to come from this local waiter. A
                        // remote prompt can independently reject with the same signal's
                        // reason, and must still propagate as a provider failure.
                        if (terminalSettlementSignal.aborted && error === abortReason(terminalSettlementSignal))
                            handoff.localSettlementAbortReason = error;
                        throw error;
                    }
                };
                const settleKnownRemoteTerminalAndWait = async () => {
                    const settling = terminalSettlement.settle();
                    try {
                        // Let the first short, foreground local batch finish even when the
                        // remote prompt was cancelled. Only a retained background retry is
                        // a cancellable wait; a successful known-terminal settle must land
                        // before the aborted consumer returns.
                        return await settling;
                    }
                    catch (error) {
                        if (!(error instanceof AcpLocalSettlementError))
                            throw error;
                        await waitForKnownTerminalSettlement();
                        return terminalSettlement.committed();
                    }
                };
                const handlePromptResponse = async (response, settlementAlreadyComplete = false) => {
                    remoteSettled = true;
                    stopWatchingInput?.();
                    if (response.stopReason !== 'end_turn' || promptSignal.aborted) {
                        hostInstructionOutcome = 'failed';
                        updateDeliveredHostInstructions();
                    }
                    if (response.stopReason === 'cancelled')
                        self.sessionControls.markConfirmedUserModeForRestore(sessionKey, runtime);
                    const confirmedRemoteCancellation = response.stopReason === 'cancelled' &&
                        options.signal?.aborted !== true &&
                        !promptSignal.aborted &&
                        !interruptedForInput;
                    try {
                        await contentDeliveryTail;
                        activities.finishExternalDelegations();
                        if (historyNotice)
                            activities.scheduleActivity({
                                activityId: 'history-continuation',
                                kind: 'other',
                                status: 'completed',
                                presentation: hostLocale(self.hostRoot)?.startsWith('zh')
                                    ? '已建立新的 Agent 会话，根据 DSH 历史继续。'
                                    : 'Started a new Agent session with context from DSH history.',
                            });
                        activities.settleRunningActivities();
                        await activities.written();
                        // Keep the native turn open until the known terminal response has
                        // been durably settled. A local write failure waits on its retained
                        // task; it never turns the already completed ACP prompt into recovery.
                        const committedBinding = settlementAlreadyComplete
                            ? terminalSettlement.committed()
                            : await settleKnownRemoteTerminalAndWait();
                        stopWatchingDirectory?.();
                        let continuationBinding = committedBinding;
                        if (changedWorkingDirectory !== undefined &&
                            options.signal?.aborted === true &&
                            committedBinding !== undefined) {
                            const canFork = runtime.fork !== undefined && supportsFork(runtime.agentCapabilities);
                            await durableSidecar.writeRecoveryState({
                                dshSessionId: sessionKey,
                                kind: canFork ? 'reconnect-required' : 'reconciliation-required',
                                cause: canFork ? 'cwd-handoff-pending' : 'cwd-changed',
                                detail: canFork
                                    ? 'The directory change is saved. Its ACP context handoff will finish when you continue.'
                                    : self.directoryForkUnavailable('restoreDirectory', runtime.liveAgentCapabilities),
                                ...(canFork ? { targetCwd: changedWorkingDirectory } : {}),
                                provider: committedBinding.provider,
                                acpSessionId: committedBinding.agentSessionId,
                                generation: committedBinding.generation,
                                updatedAt: Date.now(),
                            });
                        }
                        if (changedWorkingDirectory !== undefined && options.signal?.aborted !== true) {
                            if (session === undefined || committedBinding === undefined)
                                throw LlmError.fromFailure({
                                    message: 'ACP directory handoff has no durable binding',
                                    code: 'ACP_BINDING_UNAVAILABLE',
                                });
                            continuationBinding = await self.forkWorkingDirectory(sessionKey, session, committedBinding, runtimeKey, runtime, profile, changedWorkingDirectory, terminalSettlementSignal);
                        }
                        const projectAfterFinish = async () => {
                            if (activities.externalDelegations.length === 0 ||
                                committedBinding === undefined ||
                                self.projectExternalDelegation === undefined)
                                return;
                            const binding = committedBinding;
                            const projectBatch = async (project) => {
                                for (const delegation of activities.externalDelegations) {
                                    try {
                                        const childSessionId = await project(delegation, {
                                            profileId: self.profileId,
                                            bindingGeneration: binding.generation,
                                            rootAcpSessionId: binding.agentSessionId,
                                            parentDshSessionId: sessionKey,
                                            // Child transcript metadata retains the immutable parent project.
                                            parentCwd: self.canonicalCwd(session?.header?.cwd),
                                            ...(session?.header?.delegationDepth === undefined
                                                ? {}
                                                : { parentDelegationDepth: session.header.delegationDepth }),
                                        });
                                        if (childSessionId !== undefined) {
                                            activities.scheduleActivity({
                                                activityId: `delegated-record:${delegation.vendorDelegationKey}`,
                                                kind: 'delegated',
                                                status: 'completed',
                                                presentation: delegation.label,
                                                rawDetail: activityRawDetail({
                                                    projectedChildSessionId: childSessionId,
                                                    resultCompleteness: delegation.result.completeness,
                                                    ...(delegation.sourceToolCallId === undefined
                                                        ? {}
                                                        : { sourceToolCallId: delegation.sourceToolCallId }),
                                                }),
                                            });
                                        }
                                    }
                                    catch (error) {
                                        activities.scheduleActivity({
                                            activityId: `delegated-record:${delegation.vendorDelegationKey}`,
                                            kind: 'delegated',
                                            status: 'failed',
                                            presentation: delegation.label,
                                            rawDetail: activityRawDetail({
                                                projection: 'unavailable',
                                                reason: error instanceof Error ? error.message : String(error),
                                                ...(delegation.sourceToolCallId === undefined
                                                    ? {}
                                                    : { sourceToolCallId: delegation.sourceToolCallId }),
                                            }),
                                        });
                                    }
                                }
                                await activities.written();
                            };
                            try {
                                await self.projectExternalDelegation(projectBatch);
                            }
                            catch (error) {
                                // An unavailable owner records the same per-child failure without using persistence.
                                await projectBatch(async () => {
                                    throw error;
                                });
                            }
                        };
                        let committedActivitySeq = 0;
                        if (typeof durableSidecar.activityHead === 'function') {
                            try {
                                committedActivitySeq = await durableSidecar.activityHead(sessionKey);
                            }
                            catch {
                                // Activity is a presentation partition. A broken activity head
                                // must not turn a successfully settled ACP prompt into an
                                // outcome-unknown recovery gate.
                                try {
                                    await durableSidecar.append(sessionKey, {
                                        kind: 'degradation',
                                        data: {
                                            code: 'activity-head-unavailable',
                                            items: [{ type: 'activity-head', reason: 'activity cursor could not be read at turn finish' }],
                                            keptPreviewChars: 0,
                                            truncated: false,
                                        },
                                    });
                                }
                                catch {
                                    /* best effort diagnostic */
                                }
                            }
                        }
                        await writeUnsupportedChunkAudit();
                        const receiptAnchor = admissionProof?.anchorMessageId;
                        const anchored = receiptAnchor !== undefined && receiptAnchor === currentAnchor;
                        const imDelivery = anchored && originalImKey ? captureImDisconnect(self.hostRoot, sessionKey, originalImKey) : undefined;
                        const userDigest = anchored
                            ? directTextDigest(messages.find((message) => message.id === receiptAnchor))
                            : undefined;
                        const replayPayload = (response.stopReason === 'cancelled' && !confirmedRemoteCancellation) ||
                            continuationBinding === undefined ||
                            continuationBinding.agentSessionId.length === 0
                            ? undefined
                            : {
                                kind: 'dsh-acp',
                                version: 1,
                                ownerDshSessionId: sessionKey,
                                profileId: self.profileId,
                                profileGeneration: continuationBinding.generation,
                                agentSessionId: continuationBinding.agentSessionId,
                                bindingEpoch: continuationBinding.bindingEpoch ?? continuationBinding.generation,
                                launchFingerprint: acpCanonicalHash16(continuationBinding.launchFingerprint),
                                committedPromptOrdinal: continuationBinding.committedPromptOrdinal ?? 0,
                                committedActivitySeq,
                                ...(imDelivery && { imDelivery }),
                                ...(userDigest && { directTextDigest: userDigest }),
                                ...(receiptAnchor !== undefined && { activityAnchorMessageId: receiptAnchor }),
                                ...(runtime.historyForkPoint === undefined ? {} : { historyForkPoint: runtime.historyForkPoint }),
                            };
                        const responseLocale = response.stopReason !== 'end_turn' ||
                            !visibleContentEmitted ||
                            profileKind === 'devin' ||
                            verification?.matches()
                            ? turnLocale()
                            : undefined;
                        const reportedFinish = finishReason(response.stopReason, responseLocale, response.stopReason === 'refusal' && isCodeBuddyConnection(profile, runtime.agentInfo?.name)
                            ? response
                            : undefined);
                        let responseFinish = interruptedForInput && options.signal?.aborted !== true && reportedFinish.kind !== 'error'
                            ? { kind: 'stop' }
                            : reportedFinish;
                        if (response.stopReason === 'end_turn' &&
                            verification?.matches() &&
                            !interruptedForInput &&
                            !promptSignal.aborted &&
                            !options.signal?.aborted &&
                            !blockedReasons.size &&
                            !teammateReportConfirmed &&
                            !turnConclusionConfirmed) {
                            responseFinish = {
                                kind: 'error',
                                failure: {
                                    code: 'ACP_VERIFICATION_REQUIRED',
                                    message: /^zh(?:[-_]|$)/i.test(responseLocale ?? '')
                                        ? 'Antigravity 只返回了验证提示。请在 Antigravity 中完成验证，并在重试前检查已执行的操作。'
                                        : 'Antigravity only returned a verification notice. Please verify in Antigravity and check for any completed actions before retrying.',
                                },
                            };
                        }
                        // The subagent result uses the last assistant message. Include the Host's observed
                        // blocker even if the Agent returns partial work or claims the operation succeeded.
                        const delegationBlock = blockedReasons.size ? [...blockedReasons].join('\n') : undefined;
                        if (delegationBlock !== undefined &&
                            !interruptedForInput &&
                            !options.signal?.aborted &&
                            !promptSignal.aborted) {
                            reply.text((visibleContentEmitted ? '\n\n' : '') + delegationBlock);
                            if (teammateReportConfirmed) {
                                try {
                                    await blockedMember?.reportBlockedToLead?.(delegationBlock, promptSignal);
                                }
                                catch {
                                    self.log?.('dsh-acp could not deliver the delegated approval notice to the Lead', {
                                        operation: 'permission',
                                    });
                                }
                            }
                        }
                        // ACP deliberately separates private reasoning from the visible
                        // assistant answer.  A successful turn that only emitted
                        // agent_thought_chunk is therefore not a usable DSH answer.  Do not
                        // promote reasoning to text (or guess a trailing sentence); surface
                        // a stable provider error so DSH does not present an apparently
                        // successful, answer-less turn.
                        const hasCompletedReport = response.stopReason === 'end_turn' &&
                            teammateReportConfirmed &&
                            !promptSignal.aborted &&
                            options.signal?.aborted !== true;
                        const hasConcludedTurnTool = response.stopReason === 'end_turn' &&
                            turnConclusionConfirmed &&
                            !promptSignal.aborted &&
                            options.signal?.aborted !== true;
                        const hasSuccessfulToolResult = response.stopReason === 'end_turn' &&
                            successfulToolResultConfirmed &&
                            !promptSignal.aborted &&
                            options.signal?.aborted !== true;
                        // A failed tool explains an empty reply, but cannot turn it into a
                        // successful answer or prove that a permission rule caused it.
                        // Use current typed activity state, never words in vendor output.
                        const failedTools = activities.failedTools();
                        const hasFailedTool = failedTools.length > 0;
                        const hasDeliveredPlan = response.stopReason === 'end_turn' &&
                            !hasIm &&
                            session?.publishPlan !== undefined &&
                            session.header?.origin !== 'subagent' &&
                            !hasFailedTool &&
                            !delegationBlock &&
                            !promptSignal.aborted &&
                            options.signal?.aborted !== true &&
                            activities.hasVisiblePlan(currentAnchor);
                        const hasMissingDevinFollowUp = visibleContentEmitted &&
                            response.stopReason === 'end_turn' &&
                            profileKind === 'devin' &&
                            failedTools.some((activity) => {
                                const owner = activities.ownerOf(activity.activityId);
                                if (owner !== currentAnchor || !activity.activityId.startsWith('tool:'))
                                    return false;
                                const start = activities.toolStart(activity.activityId.slice('tool:'.length));
                                if (start === undefined || start.anchor !== owner)
                                    return false;
                                return (start.seq > (lastVisibleResponseByAnchor.get(owner) ?? 0) &&
                                    start.seq > (deliveredHostConclusionByAnchor.get(owner) ?? 0));
                            });
                        const isChinese = responseLocale !== undefined && /^zh(?:[-_]|$)/i.test(responseLocale);
                        // This records a delivered Host tool result, not completion of the user's broader task.
                        const finalReason = responseFinish.kind === 'stop' &&
                            !visibleContentEmitted &&
                            !interruptedForInput &&
                            !hasCompletedReport &&
                            !hasConcludedTurnTool &&
                            !hasSuccessfulToolResult &&
                            !hasDeliveredPlan
                            ? {
                                kind: 'error',
                                failure: {
                                    code: delegationBlock ? 'ACP_DELEGATED_INPUT_REQUIRED' : 'ACP_NO_VISIBLE_RESPONSE',
                                    message: delegationBlock ??
                                        (response.stopReason === 'end_turn'
                                            ? approvalFailureMessage(isChinese, activities.approvalFailure(currentAnchor, failedTools))
                                            : undefined) ??
                                        emptyResponseMessage(isChinese, hasFailedTool),
                                },
                            }
                            : responseFinish.kind === 'stop' && !interruptedForInput && hasMissingDevinFollowUp
                                ? {
                                    kind: 'error',
                                    failure: {
                                        code: 'ACP_INCOMPLETE_TOOL_RESPONSE',
                                        message: isChinese
                                            ? '工具调用失败后，Devin 未返回后续回复。请查看失败步骤的详情。'
                                            : 'A tool call failed, and Devin ended this turn without a follow-up response. See the failed step for details.',
                                    },
                                }
                                : responseFinish;
                        // Start the projection transaction before publishing finish so its
                        // canonical sidecar payload is already durable if the host exits.
                        // The projector then waits at its parent barrier until DSH consumes
                        // this finish and durably closes the parent turn. Projection is an
                        // additive record and must never delay or rewrite the Agent answer.
                        self.startExternalProjection(projectAfterFinish);
                        if (response.stopReason === 'cancelled') {
                            handoff.afterTerminalFinish(async () => {
                                // Only a vendor-initiated cancellation is mirrored into the
                                // native AgentLoop. User Stop and normal input steering already
                                // own their native cancellation boundary.
                                if (confirmedRemoteCancellation &&
                                    options.signal?.aborted !== true &&
                                    !promptSignal.aborted &&
                                    !interruptedForInput)
                                    remoteCancellationHook?.();
                                await cancelledRuntimeRetirement;
                            });
                        }
                        // ACP prompt usage has no confirmed cross-Agent accounting contract:
                        // counts may be cumulative and input may include cache traffic.
                        // DSH usage requires per-attempt, disjoint input/cache buckets. Keep
                        // native accounting absent until that translation is provable;
                        // Agent context occupancy remains available through usage_update.
                        const cancelledModel = response.stopReason === 'cancelled' && runtime.cancelledSessionRefreshPending === true;
                        if (managedTurn &&
                            committedBinding &&
                            (cancelledModel || (response.stopReason === 'end_turn' && finalReason.kind === 'stop'))) {
                            try {
                                await managedTurn.commit(durableSidecar, sessionKey, committedBinding, acpModelConfigOption(runtime.configOptions)?.currentValue, cancelledModel ? 'cancelled' : 'completed');
                                self.controlsChanged?.(sessionKey);
                            }
                            catch {
                                self.log?.('Failed to save the confirmed ACP model for this session');
                            }
                        }
                        pushChunk({
                            type: 'finish',
                            reason: finalReason,
                            ...(replayPayload === undefined ? {} : { replayState: { response: replayPayload } }),
                        });
                        if (response.stopReason === 'cancelled') {
                            // Retire the vendor process after response settlement. This also
                            // runs for native Stop, whose aborted consumer may never request
                            // another iterator item to acknowledge the finish callback.
                            cancelledRuntimeRetirement = (async () => {
                                try {
                                    await runtime.retireCancelledSession?.();
                                }
                                catch {
                                    try {
                                        self.log?.('ACP cancelled runtime cleanup failed');
                                    }
                                    catch {
                                        /* cleanup diagnostics cannot change persisted output */
                                    }
                                }
                            })();
                        }
                        // A raw end_turn can still fail projection or produce an error
                        // finish. Reuse requires the complete successful response path as
                        // well as an acknowledged instruction replacement.
                        if (hostInstructionOutcome !== 'failed')
                            hostInstructionOutcome =
                                response.stopReason === 'end_turn' && finalReason.kind === 'stop' ? 'succeeded' : 'failed';
                        updateDeliveredHostInstructions();
                    }
                    catch (error) {
                        hostInstructionOutcome = 'failed';
                        updateDeliveredHostInstructions();
                        activities.settleRunningActivities();
                        await activities.written();
                        if (changedWorkingDirectory !== undefined && error instanceof LlmError) {
                            failure = error;
                            return;
                        }
                        if (terminalSettlementSignal.aborted) {
                            // Even if response projection failed before the first settle
                            // call, this confirmed remote terminal still needs a retained
                            // local task. Start/retain it without making Stop wait for I/O.
                            if (!terminalSettlement.started())
                                void terminalSettlement.settle().catch(() => undefined);
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = abortReason(terminalSettlementSignal);
                            return;
                        }
                        let localSettlementFailure = error instanceof AcpLocalSettlementError ? error : undefined;
                        try {
                            if (localSettlementFailure === undefined)
                                await settleKnownRemoteTerminalAndWait();
                            else {
                                await waitForKnownTerminalSettlement();
                                localSettlementFailure = undefined;
                            }
                        }
                        catch (settlementError) {
                            localSettlementFailure = settlementError;
                        }
                        if (terminalSettlementSignal.aborted) {
                            if (!terminalSettlement.started())
                                void terminalSettlement.settle().catch(() => undefined);
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = abortReason(terminalSettlementSignal);
                            return;
                        }
                        retainHealthyRuntimeAfterNotDispatched = true;
                        failure =
                            localSettlementFailure === undefined
                                ? LlmError.fromFailure({
                                    message: 'The ACP Agent completed, but the response could not be projected into the DSH turn.',
                                    code: 'ACP_RESPONSE_PROJECTION_FAILED',
                                }, { cause: error })
                                : LlmError.fromFailure({
                                    message: localSettlementFailure instanceof Error
                                        ? localSettlementFailure.message
                                        : 'ACP results are not saved yet; local storage will retry automatically.',
                                    code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                                }, { cause: localSettlementFailure });
                    }
                    finally {
                        done = true;
                        wake?.();
                        wake = undefined;
                    }
                };
                const prompting = promptResult.then(handlePromptResponse, async (error) => {
                    remoteSettled = true;
                    hostInstructionOutcome = 'failed';
                    updateDeliveredHostInstructions();
                    stopWatchingInput?.();
                    stopWatchingDirectory?.();
                    const settlementFailure = error instanceof AcpHostSettlementError ? error : undefined;
                    if (settlementFailure?.code === 'ACP_HOST_FEEDBACK_COMMIT_FAILED' &&
                        settlementFailure.remoteOutcomeKnown === true) {
                        const response = settlementFailure.remoteResponse;
                        if (response !== undefined) {
                            if (response.stopReason === 'cancelled')
                                self.sessionControls.markConfirmedUserModeForRestore(sessionKey, runtime);
                            try {
                                await settleKnownRemoteTerminalAndWait();
                                await handlePromptResponse(response, true);
                            }
                            catch (settlementError) {
                                if (terminalSettlementSignal.aborted) {
                                    retainHealthyRuntimeAfterNotDispatched = true;
                                    failure = abortReason(terminalSettlementSignal);
                                    done = true;
                                    wake?.();
                                    wake = undefined;
                                    return;
                                }
                                await contentDeliveryTail.catch(() => undefined);
                                await writeUnsupportedChunkAudit();
                                activities.finishExternalDelegations();
                                activities.settleRunningActivities();
                                await activities.written();
                                retainHealthyRuntimeAfterNotDispatched = true;
                                failure = LlmError.fromFailure({
                                    message: settlementError instanceof Error
                                        ? settlementError.message
                                        : 'ACP results are not saved yet; local storage will retry automatically.',
                                    code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                                }, { cause: settlementError });
                                done = true;
                                wake?.();
                                wake = undefined;
                            }
                            return;
                        }
                        try {
                            await terminalSettlement.settle();
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = LlmError.fromFailure({
                                message: 'The ACP Agent completed, but its response could not be recovered to finish the turn.',
                                code: 'ACP_HOST_FEEDBACK_COMMIT_FAILED',
                            }, { cause: error });
                        }
                        catch (settlementError) {
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = LlmError.fromFailure({
                                message: settlementError instanceof Error
                                    ? settlementError.message
                                    : 'ACP results are not saved yet; local storage will retry automatically.',
                                code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                            }, { cause: settlementError });
                        }
                        done = true;
                        wake?.();
                        wake = undefined;
                        return;
                    }
                    await contentDeliveryTail.catch(() => undefined);
                    await writeUnsupportedChunkAudit();
                    activities.finishExternalDelegations();
                    activities.settleRunningActivities();
                    await activities.written();
                    const authRejected = error instanceof AcpClientError && error.kind === 'auth_required';
                    if (error instanceof AcpPromptNotDispatchedError && settlementFailure === undefined) {
                        try {
                            // This input never reached ACP. Remove only its exact guard so
                            // the same input can be retried; do not advance the binding's
                            // consumed-history head or replace its last runtime snapshot.
                            await self.continuity.settlements.settle(sessionKey, dispatchKey, (sink) => sink.clearUndispatchedDispatch(sessionKey, dispatchKey), self, () => self.controlsChanged?.(sessionKey), self.settlementSink, self.profileId);
                            if (error.cancelled) {
                                pushChunk({
                                    type: 'finish',
                                    reason: interruptedForInput && !options.signal?.aborted ? { kind: 'stop' } : finishReason('cancelled'),
                                });
                            }
                            else {
                                await recordUnsentModelInput();
                                failure = LlmError.fromFailure({ message: error.message, code: error.code }, { cause: error });
                            }
                        }
                        catch (settlementError) {
                            failure = LlmError.fromFailure({
                                message: settlementError instanceof Error
                                    ? settlementError.message
                                    : 'ACP results are not saved yet; local storage will retry automatically.',
                                code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                            }, { cause: settlementError });
                        }
                        // Outer cleanup releases the stale runtime even when its local
                        // settlement is retained. The retry owns a fresh exact restore.
                        done = true;
                        wake?.();
                        wake = undefined;
                        return;
                    }
                    if (settlementFailure?.code === 'ACP_HOST_TOOL_NOT_DISPATCHED') {
                        try {
                            await terminalSettlement.settle();
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = LlmError.fromFailure({
                                message: 'The ACP Agent ended its response before the DSH Host tool was dispatched',
                                code: 'ACP_HOST_TOOL_NOT_DISPATCHED',
                            }, { cause: error });
                        }
                        catch (settlementError) {
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = LlmError.fromFailure({
                                message: settlementError instanceof Error
                                    ? settlementError.message
                                    : 'ACP results are not saved yet; local storage will retry automatically.',
                                code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                            }, { cause: settlementError });
                        }
                        done = true;
                        wake?.();
                        wake = undefined;
                        return;
                    }
                    // The Agent answered this prompt with a JSON-RPC error (rate limit,
                    // quota, an internal failure). That is a known failed turn on a live
                    // connection, not a lost transport: settle it and keep the session
                    // usable instead of demanding recovery. A cancellation error keeps
                    // the cancellation path's own handling.
                    if (settlementFailure === undefined &&
                        error instanceof AcpClientError &&
                        (error.kind === 'resource-exhausted' || error.kind === 'protocol-error') &&
                        error.cause instanceof RequestError &&
                        error.cause.code !== -32800) {
                        try {
                            const committedBinding = await terminalSettlement.settle();
                            if (managedTurn && committedBinding) {
                                try {
                                    await managedTurn.recordFailure(durableSidecar, sessionKey, committedBinding);
                                    self.controlsChanged?.(sessionKey);
                                }
                                catch {
                                    self.log?.('Failed to save the ACP model response failure');
                                }
                            }
                            retainHealthyRuntimeAfterNotDispatched = true;
                            const zh = turnLocale()?.toLowerCase().startsWith('zh') ?? false;
                            const message = requestFailureMessage(error.cause, error.code, zh, {
                                peer: runtime.agentInfo?.name,
                                quotaWindow: error.quotaWindow,
                                streamRetryAt: usageClock?.anchor === currentAnchor ? usageClock.clock : undefined,
                                approvalRetryAt: () => {
                                    const review = activities.approvalFailure(currentAnchor);
                                    return review?.kind === 'usageLimit' ? review.retryAt : undefined;
                                },
                                internalFallback: () => approvalFailureMessage(zh, activities.approvalFailure(currentAnchor)),
                            });
                            failure = LlmError.fromFailure({ message, code: error.code }, { cause: error });
                        }
                        catch (settlementError) {
                            retainHealthyRuntimeAfterNotDispatched = true;
                            failure = LlmError.fromFailure({
                                message: settlementError instanceof Error
                                    ? settlementError.message
                                    : 'ACP results are not saved yet; local storage will retry automatically.',
                                code: 'ACP_LOCAL_SETTLEMENT_FAILED',
                            }, { cause: settlementError });
                        }
                        done = true;
                        wake?.();
                        wake = undefined;
                        return;
                    }
                    const reconciliationRequired = settlementFailure?.code === 'ACP_HOST_TOOL_RECONCILIATION_REQUIRED' ||
                        settlementFailure?.code === 'ACP_HOST_FEEDBACK_COMMIT_FAILED';
                    const disconnectedBinding = error instanceof AcpDisconnectedError &&
                        settlementFailure === undefined &&
                        !options.signal?.aborted &&
                        admissionProof !== undefined &&
                        canRestoreOriginal
                        ? originalBinding
                        : undefined;
                    const imDisconnect = disconnectedBinding && currentAnchor === admissionProof?.anchorMessageId
                        ? captureImDisconnect(self.hostRoot, sessionKey, originalImKey)
                        : undefined;
                    const recoveryState = {
                        dshSessionId: sessionKey,
                        kind: reconciliationRequired ? 'reconciliation-required' : 'outcome-unknown',
                        cause: authRejected ? 'auth-required' : disconnectedBinding ? 'transport-disconnected' : 'load-failed',
                        ...(disconnectedBinding
                            ? {
                                disconnectedDispatchKey: dispatchKey,
                                ...(imDisconnect && { imDisconnect }),
                                generation: disconnectedBinding.generation,
                                acpSessionId: disconnectedBinding.agentSessionId,
                            }
                            : runtime.acpSessionId === undefined
                                ? {}
                                : { acpSessionId: runtime.acpSessionId }),
                        detail: authRejected
                            ? 'The Agent requested sign-in after the prompt was sent. Its execution outcome is unknown.'
                            : settlementFailure?.code === 'ACP_HOST_FEEDBACK_COMMIT_FAILED'
                                ? 'The ACP tool feedback commit into the native Agent inbox could not be confirmed; inspect the Agent session before continuing.'
                                : reconciliationRequired
                                    ? 'A DSH Host tool failed inside the Host before its result was recorded, or was still executing when the ACP Agent ended its response; inspect both sides before continuing.'
                                    : 'ACP prompt ended before its remote outcome was confirmed',
                        provider: options.provider,
                        updatedAt: Date.now(),
                    };
                    try {
                        if (self.sidecar === undefined)
                            throw new Error('ACP sidecar unavailable');
                        await self.sidecar?.writeRecoveryState(recoveryState);
                    }
                    catch {
                        self.recovery.remember(disconnectedBinding ? { ...recoveryState, cause: 'load-failed' } : recoveryState);
                    }
                    await self.releaseRuntime(runtimeKey, runtime);
                    failure =
                        settlementFailure === undefined
                            ? error
                            : LlmError.fromFailure({
                                message: recoveryState.detail,
                                code: reconciliationRequired ? 'ACP_RECONCILIATION_REQUIRED' : 'ACP_RECOVERY_REQUIRED',
                            }, { cause: error });
                    done = true;
                    wake?.();
                    wake = undefined;
                });
                self.pendingTerminalResponses.add(prompting);
                const releasePrompting = () => self.pendingTerminalResponses.delete(prompting);
                void prompting.then(releasePrompting, releasePrompting);
                try {
                    while (!done || queue.length > 0) {
                        if (queue.length === 0)
                            await new Promise((resolve) => {
                                wake = resolve;
                            });
                        const chunk = queue.shift();
                        if (chunk !== undefined)
                            yield chunk;
                    }
                    if (failure !== undefined) {
                        // Agent-loop only persists structured provider codes from LlmError.
                        // Preserve the ACP taxonomy at that host boundary instead of letting
                        // a classified AcpClientError degrade to UNKNOWN in the turn UI.
                        if (failure instanceof AcpDisconnectedError ||
                            (failure instanceof AcpClientError &&
                                failure.kind === 'auth_required' &&
                                failure.cause instanceof RequestError)) {
                            const zh = turnLocale()?.toLowerCase().startsWith('zh') ?? false;
                            const why = failure instanceof AcpDisconnectedError
                                ? zh
                                    ? 'Agent 连接已中断。'
                                    : 'The Agent disconnected.'
                                : signInFailureHint(failure.cause, zh);
                            const advice = failure instanceof AcpDisconnectedError
                                ? zh
                                    ? '本轮执行结果未知，请先核对已完成的操作，再决定是否重试。'
                                    : ' The outcome is unknown. Check what ran before retrying.'
                                : zh
                                    ? '请求已发出，无法确认 Agent 在认证失败前做了哪些操作。不会自动重发，请先核对文件和任务记录。'
                                    : ' The request was sent. The Agent may have acted before authentication failed. It will not be resent automatically. Check your files and task history first.';
                            throw LlmError.fromFailure({ message: why + advice, code: failure.code }, { cause: failure });
                        }
                        if (failure instanceof AcpClientError && failure.kind !== 'crash') {
                            throw LlmError.fromFailure({ message: failure.message, code: failure.code }, { cause: failure });
                        }
                        throw failure;
                    }
                }
                finally {
                    stopWatchingInput?.();
                    stopWatchingDirectory?.();
                    terminalSettlementWait.dispose();
                    // AgentLoop closes the iterator as soon as an aborted turn observes a
                    // final ACP update. Keep return() pending until the matching prompt has
                    // confirmed cancellation and its dispatch record is durably settled;
                    // otherwise an immediate next turn can see a false uncertain outcome.
                    if (options.signal?.aborted === true) {
                        await prompting;
                        await cancelledRuntimeRetirement;
                    }
                }
            }
            catch (error) {
                terminalSettlementLifetime?.();
                // Setup/read/recovery gates can fail after initialize has spawned the
                // Agent. Existing classified failure paths may already have released it.
                if (!retainHealthyRuntimeAfterNotDispatched && !retainCancelledRuntimeForRefreshRetry)
                    await self.releaseRuntime(runtimeKey, runtime);
                // Setup may fail before the prompt's structured-error boundary. The
                // native UNKNOWN fallback flattens the entire diagnostic cause chain.
                if (error instanceof AcpClientError && error.kind === 'crash')
                    throw LlmError.fromFailure({
                        message: error instanceof AcpDisconnectedError && hostLocale(self.hostRoot)?.startsWith('zh')
                            ? 'Agent 连接已中断。'
                            : error.message,
                        code: error.code,
                    }, { cause: error });
                throw error;
            }
            finally {
                reconnectLifetime?.dispose();
                stopWatchingTerminalOutcomes?.();
                stopWatchingNativeBlocks?.();
            }
        })();
    } }.executionStream
      }
    }
export const probeAndCache = {
      file: "lib/host/composition/llm-stub.js", type: 'AcpStubAdapter', hash: '929b8040f01d3dad7eb00a4861a05b9ea5c373df3bb677b7dcc73945397aa161',
      async bind(original, load, commandPrompt) {
        const { default: os } = await load("node:os")
const { errorMessage } = await load("@deepseek-ai/dsh-error")
const { acpRouteNames, disambiguateModelLabels } = await load("../../contract/model-labels.js")
const { LlmAdapter, LlmError, ReasoningEffortId } = await load("@deepseek-ai/dsh-llm")
const { acpProbeConfigKey, acpProbeFresh } = await load("../../domain/session/agent-config.js")
const { effectiveRuntimeOf, retiredAgentReason } = await load("../../contract/agent-config.js")
const { matchesReviewer } = await load("../../contract/review-cli.js")
const { modelProbeOptions, supportsAgentManagedModels } = await load("../../agents/compatibility.js")
const { acpConfigOptionsSnapshot } = await load("../../protocol/v1/config-options.js")
const { optionsForModel, reasoningChoices } = await load("../../domain/session/acp-config-options.js")
const { acpCanonicalHash16 } = await load("../../persistence/sidecar.js")
const { AcpClientConnection } = await load("../../protocol/v1/connection.js")
const { AcpClientError } = await load("../../protocol/v1/errors.js")
const { providerFailureHint } = await load("../../protocol/v1/request-error.js")
const { ACP_CURRENT_CONFIG_MODEL_ID, acpDeclaredModelRoute, acpModelConfigOption, acpModelSelection, } = await load("../../contract/model-selection.js")
const { redactSecretText } = await load("../../domain/observability/redaction.js")
        /**
 * Model discovery for one configured Agent. AcpProfileAdapter delegates its
 * picker and Settings queries here and owns the live conversation stream.
 */
/// <reference types="node" />
















/** Resolve ACP thought-level metadata into DSH's adapter-owned reasoning shape. */
function reasoningInfoFromConfigOptions(configOptions) {
    const choices = reasoningChoices(configOptions);
    if (!choices)
        return undefined;
    const efforts = choices.entries.map((entry) => ({
        id: ReasoningEffortId(entry.value),
        name: entry.name,
        ...(entry.description === undefined || entry.description === null ? {} : { description: entry.description }),
    }));
    const current = choices.current;
    return {
        efforts,
        ...(efforts.some((effort) => effort.id === current) ? { defaultEffort: ReasoningEffortId(current) } : {}),
    };
}
function probeModels(provider, configOptions) {
    const option = acpModelConfigOption(configOptions);
    const seen = new Set();
    const models = [];
    for (const entry of option?.options ?? []) {
        // SessionConfigSelectOptions is a flat option list OR a group list; devin's
        // 40-variant catalog arrives grouped. Flatten without assuming either.
        const options = 'options' in entry ? entry.options : [entry];
        for (const item of options) {
            // LlmRuntime.listModels rejects duplicates with INVALID_CATALOG, which
            // would fail the whole provider row — dedupe at the source instead.
            if (seen.has(item.value))
                continue;
            seen.add(item.value);
            models.push({
                provider,
                id: acpDeclaredModelRoute(item.value),
                name: item.name,
                ...(item.description === undefined || item.description === null ? {} : { description: item.description }),
            });
        }
    }
    if (models.length === 0)
        return [{ provider, id: ACP_CURRENT_CONFIG_MODEL_ID, name: acpRouteNames.en.agentCurrentConfiguration }];
    return disambiguateModelLabels(models);
}
/** A missing model is conclusive only for a fresh catalog from the actual reviewer's verified launch. */
function checkedReviewModels(agent, profile, snapshot) {
    if (snapshot?.result.kind === 'ok' &&
        matchesReviewer(agent, snapshot.result.agentInfo) &&
        acpProbeFresh(snapshot, acpProbeConfigKey(profile), Date.now()))
        return snapshot.result.models;
    if (agent !== 'devin' &&
        agent !== 'opencode' &&
        snapshot?.result.kind === 'ok' &&
        !matchesReviewer(agent, snapshot.result.agentInfo))
        return [];
    return undefined;
}
function supportsNamedModelSwitch(result, profile) {
    const option = acpModelConfigOption(result.configOptions);
    return (result.agentCapabilities?.loadSession === true &&
        supportsAgentManagedModels(result.agentInfo?.name, profile) &&
        option !== undefined &&
        option.options.some((entry) => 'options' in entry
            ? entry.options.some((item) => item.value === option.currentValue)
            : entry.value === option.currentValue));
}
/** Limit model picker errors to the first redacted line. */
function boundedProbeDiagnostic(value) {
    const firstLine = redactSecretText(value).split(/\r?\n/, 1)[0]?.trim() ?? '';
    return firstLine.length > 240 ? `${firstLine.slice(0, 237)}...` : firstLine;
}
/** The UI translates the failure kind. Other hosts can show the English fallback. */
function acpProbeFailure(error, config) {
    const phase = error instanceof AcpClientError ? error.probePhase : undefined;
    const wrap = (kind, message) => ({
        kind,
        error: LlmError.fromFailure({ message, code: 'ACP_PROBE_FAILED' }, { cause: error }),
        phase,
    });
    if (error instanceof AcpClientError) {
        const ref = ` [${error.correlationId}]`;
        if (error.providerCode)
            return wrap(error.providerCode, providerFailureHint(error.providerCode, false) + ref);
        switch (error.kind) {
            case 'spawn-failure':
                return wrap(error.kind, `Cannot start ACP agent command "${config.command}" (not found or not executable). Check its command and arguments in ACP settings${ref}`);
            case 'auth_required': {
                const hint = config.loginHint === undefined ? 'sign in with the agent CLI' : `run \`${config.loginHint}\``;
                return wrap(error.kind, `ACP agent "${config.command}" requires authentication. ${hint}, then re-check it in ACP settings${ref}`);
            }
            case 'resource-exhausted':
                return wrap(error.kind, `ACP agent "${config.command}" reported resource or usage quota exhaustion: ${boundedProbeDiagnostic(error.message) || 'resource exhausted'}${ref}`);
            case 'timeout':
                return wrap(error.kind, `ACP agent "${config.command}" did not answer initialization or session configuration discovery before the probe timeout. Verify the command, then re-check it in ACP settings${ref}`);
            case 'aborted':
                return wrap(error.kind, `ACP agent probe for "${config.command}" was cancelled${ref}`);
            case 'crash':
                return wrap(error.kind, `The Agent disconnected during model discovery. Check its connection in ACP settings.${ref}`);
            case 'protocol-error':
                return wrap(error.kind, `ACP agent probe protocol error: ${boundedProbeDiagnostic(error.message) || 'invalid ACP response'}${ref}`);
        }
    }
    const message = typeof error === 'string' ||
        (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string')
        ? errorMessage(error)
        : '';
    return wrap('protocol-error', `ACP agent probe for "${config.command}" failed: ${boundedProbeDiagnostic(message) || 'invalid ACP response'}`);
}
/** A send can race background discovery. Its exact row has priority over
 * passive picker metadata. Cancelling a send never cancels another session. */
class ModelDiscoveryQueue {
    rejected = new Set();
    waiting = new Map();
    first() {
        return this.waiting.keys().next().value;
    }
    async wait(model, probe, caller) {
        const signal = caller ? AbortSignal.any([probe, caller]) : probe;
        signal.throwIfAborted();
        const done = Promise.withResolvers();
        const finish = () => done.resolve();
        const group = this.waiting.get(model) ?? new Set();
        this.waiting.set(model, group);
        group.add(finish);
        signal.addEventListener('abort', finish, { once: true });
        try {
            await done.promise;
            signal.throwIfAborted();
        }
        finally {
            signal.removeEventListener('abort', finish);
            if (group.delete(finish) && group.size === 0)
                this.waiting.delete(model);
        }
    }
    resolve(model) {
        for (const done of this.waiting.get(model) ?? [])
            done();
        this.waiting.delete(model);
    }
    finish() {
        for (const id of this.waiting.keys())
            this.resolve(id);
    }
}
/**
 * Probe helper owned by one ACP profile adapter. `stream()` throws guidance;
 * `listModels` serves that profile's shared ModelPicker/Settings probe cache.
 * Both success and failure are cached by config hash. Settings/health consumes
 * the latest outcome, while model selection can retain the last verified
 * catalog after an automatic refresh failure for the same configuration.
 */

        return { async probeAndCache(provider, config, key, signal, queue, partial) {
        const publish = (probe) => {
            signal.throwIfAborted();
            const models = probeModels(provider, probe.configOptions);
            const entry = {
                key,
                at: Date.now(),
                result: {
                    kind: 'ok',
                    models,
                    authMethods: probe.authMethods,
                    agentInfo: probe.agentInfo,
                    agentCapabilities: probe.agentCapabilities,
                    ...('cleanup' in probe ? { cleanup: probe.cleanup } : {}),
                    capabilityHash: acpCanonicalHash16(probe.agentCapabilities ?? null),
                    protocolVersion: probe.protocolVersion,
                    ...(probe.modes ? { modes: probe.modes } : {}),
                    configOptions: acpConfigOptionsSnapshot(probe.configOptions),
                    ...(probe.modelConfigOptions === undefined
                        ? {}
                        : {
                            modelConfigOptions: Object.fromEntries(Object.entries(probe.modelConfigOptions).map(([model, options]) => [
                                model,
                                acpConfigOptionsSnapshot(options) ?? [],
                            ])),
                        }),
                },
            };
            this.cache.set(provider, entry);
            const probed = probe.agentInfo?.name === 'OpenCode' && entry.result.modelConfigOptions === undefined
                ? acpModelConfigOption(entry.result.configOptions)?.currentValue : undefined;
            this.lastGoodCatalog.set(provider, {
                key,
                ...(probed ? { modelConfigOptions: { [probed]: entry.result.configOptions } } : {}),
                models,
                configOptions: entry.result.configOptions,
                ...(entry.result.modelConfigOptions === undefined
                    ? {}
                    : { modelConfigOptions: entry.result.modelConfigOptions }),
            });
            return models;
        };
        const warn = (message) => {
            const sink = this.options.onWarn;
            if (sink)
                sink(message);
            else
                process.stderr.write(`dsh-acp: ${message}\n`);
        };
        let preparation;
        try {
            const resolution = this.options.subprocess;
            if (!resolution.ok)
                throw new AcpClientError('spawn-failure', resolution.message, { category: 'config' });
            const argv = [config.command, ...config.args];
            const preparer = this.options.prepareProbe;
            preparation = preparer === undefined ? undefined : await preparer({ provider, config, argv });
            signal.throwIfAborted();
            const runtimeId = effectiveRuntimeOf(provider.replace(/^acp-/, ''), config);
            // Resolve reasoning choices on the selected model before offering them to the user.
            const modelDiscovery = modelProbeOptions(runtimeId, config);
            const onProcessWarn = this.probeOptions.onProcessWarn ??
                (this.options.onProcessWarn === undefined
                    ? undefined
                    : (message) => this.options.onProcessWarn(provider, message));
            const probe = await AcpClientConnection.probe(preparation === undefined
                ? { argv, cwd: os.tmpdir(), env: { ...config.env }, subprocess: resolution.seam }
                : {
                    argv,
                    cwd: preparation.cwd ?? os.tmpdir(),
                    env: {},
                    spawnPlan: preparation.plan,
                    subprocess: resolution.seam,
                }, {
                ...this.probeOptions,
                ...(preparation?.cwd === undefined ? {} : { cwd: preparation.cwd }),
                ...modelDiscovery,
                signal,
                onModelCatalog: (probe) => partial(publish(probe)),
                getPreferredModel: () => queue.first() ?? this.preferred.get(provider),
                onModelRejected: (id) => {
                    queue.rejected.add(id);
                    queue.resolve(id);
                },
                onPreferredModelOptions: (model, options) => {
                    const current = this.cache.get(provider);
                    if (signal.aborted || current?.key !== key || current.result.kind !== 'ok')
                        return;
                    const result = current.result;
                    const modelConfigOptions = {
                        ...result.modelConfigOptions,
                        [model]: acpConfigOptionsSnapshot(options) ?? [],
                    };
                    this.cache.set(provider, { ...current, result: { ...result, modelConfigOptions } });
                    this.lastGoodCatalog.set(provider, {
                        key,
                        models: result.models,
                        configOptions: result.configOptions,
                        modelConfigOptions,
                    });
                    queue.resolve(model);
                    partial(result.models);
                },
                ...(onProcessWarn === undefined ? {} : { onProcessWarn }),
            });
            return publish(probe);
        }
        catch (error) {
            signal.throwIfAborted();
            const failure = acpProbeFailure(error, config);
            if (failure.kind === 'auth_required' && this.lastGoodCatalog.get(provider)?.key === key)
                this.lastGoodCatalog.delete(provider);
            this.cache.set(provider, {
                key,
                at: Date.now(),
                result: { kind: 'error', failureKind: failure.kind, error: failure.error, probePhase: failure.phase },
            });
            const catalog = this.lastGoodCatalog.get(provider);
            if (catalog?.key === key) {
                warn(`probe refresh failed for "${provider}" (${failure.error.message}); preserving previous verified model catalog`);
                return catalog.models;
            }
            throw failure.error;
        }
        finally {
            if (preparation !== undefined) {
                try {
                    await preparation.cleanup();
                }
                catch (error) {
                    warn(`probe runtime cleanup failed for "${provider}" (${error instanceof Error ? error.message : String(error)}); the disposable probe root may linger until the next probe sweep`);
                }
            }
        }
    } }.probeAndCache
      }
    }
export const acceptNotification = {
      file: "lib/domain/subagent/external-delegation.js", type: 'ExternalDelegationNormalizer', hash: 'b340b37826054a1fdbcf57d569da3913299ec42d2fa4fed5b0c2049c742cc95f',
      async bind(original, load, commandPrompt) {
        const { nonTextContentFallback } = await load("../session/assistant-content.js")
        /** Provider-specific ACP delegation evidence normalized without creating UI or DSH sessions. */

const EXTERNAL_CHILD_RESULT_PREVIEW_LIMIT = 4_000;
const EXTERNAL_DELEGATION_PENDING_LIMIT = 64;
const NATIVE_CHILD_OMITTED_RESULT = '[ACP child result omitted after exceeding the 4000-character preview limit.]';
function record(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value) {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function number(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function contentText(value) {
    if (!Array.isArray(value))
        return '';
    return value
        .flatMap((item) => record(item) && item.type === 'text' && text(item.text) !== undefined ? [item.text] : [])
        .join('\n');
}
/** Keep native child output in protocol order while matching the root turn's
 * bounded, secret-safe fallback for content DSH cannot render directly. */
function nativeChildResultChunk(value) {
    if (!record(value))
        return undefined;
    if (value.type === 'text')
        return text(value.text);
    if (value.type !== 'image' && value.type !== 'audio' && value.type !== 'resource_link' && value.type !== 'resource')
        return undefined;
    try {
        return `\n\n${nonTextContentFallback(value)}\n\n`;
    }
    catch {
        // Production notifications have already passed ACP validation. Preserve
        // this normalizer's defensive unknown-input contract for isolated callers.
        return undefined;
    }
}
/** Stateful live-frame normalizer. Load/replay frames must never be fed here. */

        return { acceptNotification(notificationValue, observedAt) {
        if (!record(notificationValue))
            return undefined;
        const sessionId = text(notificationValue.sessionId);
        const update = record(notificationValue.update) ? notificationValue.update : undefined;
        if (update === undefined)
            return undefined;
        if (this.profileKind !== 'claude')
            return this.accept(update, observedAt);
        if (update.sessionUpdate === 'subagent_spawned') {
            const childId = text(update.subagentSessionId);
            const task = text(update.task);
            if (childId === undefined || childId === sessionId || task === undefined)
                return undefined;
            this.track(`session:${childId}`, {
                startedAt: observedAt,
                label: text(update.name) ?? 'Agent delegation',
                task,
                vendorChildId: childId,
                resultChunks: [],
            });
            return undefined;
        }
        if (update.sessionUpdate === 'agent_thought_chunk')
            return undefined;
        if (update.sessionUpdate === 'agent_message_chunk' && sessionId !== undefined) {
            const pending = this.pending.get(`session:${sessionId}`);
            if (!pending || pending.resultTruncated)
                return undefined;
            const chunk = nativeChildResultChunk(update.content);
            if (chunk === undefined)
                return undefined;
            // Discard the whole preview on overflow. Slicing unredacted text can
            // split a secret and defeat the redaction applied before persistence.
            // Suppress only the exact Claude tool handback of a streamed child reply.
            if (update.content?.type === 'text') {
                if (record(update._meta?.claudeCode))
                    pending.hasClaudeText = true;
                else if (pending.hasClaudeText && update._meta?.claudeCode === undefined &&
                    typeof update.messageId === 'string' &&
                    (/^toolu?_/.test(update.messageId) || update.messageId.endsWith(':handback')) &&
                    pending.resultChars === chunk.length && pending.resultChunks?.join('') === chunk)
                    return undefined;
            }
            const nextChars = (pending.resultChars ?? 0) + chunk.length;
            if (nextChars > EXTERNAL_CHILD_RESULT_PREVIEW_LIMIT) {
                pending.resultChunks?.splice(0);
                pending.resultChars = 0;
                pending.resultTruncated = true;
            }
            else {
                pending.resultChunks?.push(chunk);
                pending.resultChars = nextChars;
            }
            return undefined;
        }
        if (update.sessionUpdate === 'subagent_state_update') {
            const childId = text(update.subagentSessionId);
            if (childId === undefined)
                return undefined;
            const key = `session:${childId}`;
            const pending = this.pending.get(key);
            if (pending === undefined)
                return undefined;
            this.pending.delete(key);
            const result = pending.resultTruncated === true ? NATIVE_CHILD_OMITTED_RESULT : (pending.resultChunks?.join('') ?? '');
            const state = text(update.state);
            const status = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'failed';
            return {
                profileKind: 'claude',
                vendorDelegationKey: childId,
                vendorChildId: childId,
                label: pending.label,
                task: { text: pending.task, source: 'vendor-meta' },
                result: {
                    // This is a synthesized projection from live child notifications;
                    // ACP does not provide or persist the child's original DSH history.
                    text: result,
                    source: 'verbatim-child-final',
                    completeness: 'final-output',
                },
                status,
                timing: { observedStartedAt: pending.startedAt, observedCompletedAt: observedAt, source: 'client-observed' },
                projectionEligible: status === 'completed' && result.trim().length > 0,
            };
        }
        return this.accept(update, observedAt);
    } }.acceptNotification
      }
    }
