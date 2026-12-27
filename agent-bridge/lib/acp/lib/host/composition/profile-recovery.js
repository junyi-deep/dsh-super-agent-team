function codexRestoreIssue(rpc) {
  if (rpc?.code !== -32600 || !rpc.data || typeof rpc.data !== 'object') return
  switch (rpc.data.reason) {
    case 'thread_active_writer':
      return 'ACP_CODEX_SESSION_IN_USE'
    case 'model_provider_mismatch':
    case 'model_provider_not_configured':
    case 'model_provider_policy_conflict':
      return 'ACP_CODEX_PROVIDER_CHANGED'
  }
}
function codexRestoreMessage(rpc, locale, unsent) {
  if (!codexRestoreIssue(rpc)) return
  const zh = !locale || locale === 'auto' || locale.startsWith('zh')
  const message = {
    thread_active_writer: zh
      ? '另一个 Codex 客户端正在使用原会话。请先在那边关闭这条会话，再回来重试。'
      : 'Another Codex client is using this thread. Close the thread there, then retry here.',
    model_provider_mismatch: zh
      ? '当前 Codex 模型服务商与原会话不一致。请切回原服务商后重试。'
      : 'Switch back to the original Codex model provider before retrying.',
    model_provider_not_configured: zh
      ? '找不到原会话使用的 Codex 模型服务商。请恢复原配置后重试。'
      : 'Restore the missing Codex provider configuration before retrying.',
    model_provider_policy_conflict: zh
      ? '当前策略不允许使用原会话的 Codex 模型服务商。请联系管理员核对策略。'
      : 'Current policy disallows the original Codex provider. Check with your administrator.',
  }[rpc.data.reason]
  return unsent ? message + (zh ? '本条消息未发送。' : ' This message was not sent.') : message
}
import { stagePlanReplay } from "./identified-plans.js";
import { SessionId } from '@deepseek-ai/dsh-session/types';
import { LlmError } from '@deepseek-ai/dsh-llm';
import { RequestError } from '@agentclientprotocol/sdk';
import { AcpClientError } from "../../protocol/v1/errors.js";
import { isRetryableAcpSessionLock } from "../../protocol/v1/connection.js";
import { isTemporaryDisconnect } from "./original-session-setup.js";
/** A missing command, workspace or model cannot establish that the Agent lost its session. */
export function classifyRestoreFailure(error, sessionId) {
    const rpcError = error instanceof AcpClientError && error.cause instanceof RequestError ? error.cause : undefined;
    const message = rpcError?.message ?? (error instanceof Error ? error.message : String(error));
    const absent = /\bsession(?:[ _-]?id)?(?:\s+['"`]?([^'"`\s]+)['"`]?)?[ _-]+(?:not[ _-]?found|does not exist)\b/i.exec(message);
    if ((absent && (absent[1] === undefined || absent[1] === sessionId)) ||
        /\b(?:unknown[ _-]+session(?:[ _-]?id)?|no session found)\b/i.test(message) ||
        /会话不存在|(?:未找到|找不到)(?:该|此)?会话(?=$|[。：:，、(（\s])/.test(message) ||
        (rpcError?.code === -32002 &&
            typeof rpcError.data === 'object' &&
            rpcError.data !== null &&
            'uri' in rpcError.data &&
            rpcError.data.uri === sessionId))
        return { kind: 'session-lost', cause: 'id-not-found', code: 'ACP_SESSION_NOT_FOUND' };
    if (/does not advertise session\/(?:load|resume)|cannot restore the (?:saved|original) (?:Agent )?session/i.test(message))
        return {
            kind: 'reconciliation-required',
            cause: 'capability-missing',
            code: 'ACP_RECONCILIATION_REQUIRED',
        };
    return { kind: 'reconnect-required', cause: 'load-failed', code: 'ACP_RECONNECT_REQUIRED' };
}
export function retryableRestoreReason(error) {
    if (isTemporaryDisconnect(error))
        return 'disconnect';
    if (!(error instanceof AcpClientError))
        return;
    if (error.kind === 'auth_required')
        return 'auth';
    if (isRetryableAcpSessionLock(error.cause))
        return 'locked';
}
/** Only use during setup, before session/prompt. A later auth error can follow silent remote work. */
export function retryableRestoreMessage(error, locale, unsent) {
    if (error instanceof AcpClientError && error.cause instanceof RequestError) {
        const hint = codexRestoreMessage(error.cause, locale, unsent);
        if (hint) return hint;
    }
    const reason = retryableRestoreReason(error);
    if (!reason)
        return;
    if (locale?.startsWith('zh')) {
        const message = {
            locked: '原会话正被另一个 Agent 客户端使用。关闭该客户端后，可在此聊天再次发送。',
            auth: 'Agent 需要重新登录。登录后，可在此聊天再次发送。',
            disconnect: '连接原 Agent 会话时中断。连接恢复后，可在此聊天再次发送。',
        }[reason];
        return unsent ? `${message}这条消息尚未发送。` : message;
    }
    const message = {
        locked: 'Another Agent client has the original session open. Close that client, then send again in this chat.',
        auth: 'The Agent requires sign-in. Sign in, then send again in this chat.',
        disconnect: 'The connection to the original Agent session was interrupted. Once it is back, send again in this chat.',
    }[reason];
    return unsent ? `${message} This message was not sent.` : message;
}
export function unsentAfterRestoreFailure(locale, missing) {
    if (locale?.startsWith('zh'))
        return missing ? '找不到原 Agent 会话，这条消息尚未发送。' : '未能重连原 Agent 会话，这条消息尚未发送。';
    return missing
        ? 'The original Agent session could not be found. This message was not sent.'
        : 'The original Agent session could not be reconnected. This message was not sent.';
}
/** Retain recovery evidence even when durable storage is temporarily unavailable. */
export class ProfileRecovery {
    sidecar;
    executionOwners;
    controlsChanged;
    sessionOf;
    warn;
    inMemoryRecoveryRequired = new Map();
    inMemoryRecoveryStates = new Map();
    constructor(sidecar, executionOwners, controlsChanged, sessionOf, warn) {
        this.sidecar = sidecar;
        this.executionOwners = executionOwners;
        this.controlsChanged = controlsChanged;
        this.sessionOf = sessionOf;
        this.warn = warn;
    }
    assertDispatchable(key) {
        const sharedFallback = this.executionOwners.getRecoveryFallback(key);
        if (sharedFallback !== undefined && sharedFallback.kind !== 'healthy')
            throw LlmError.fromFailure({
                message: sharedFallback.detail ?? 'ACP session requires recovery before another prompt',
                code: 'ACP_RECOVERY_REQUIRED',
            });
        try {
            this.executionOwners.assertQuiescent(key);
        }
        catch (error) {
            throw LlmError.fromFailure({
                message: 'ACP Host tool execution is still active; recovery must wait for it to settle',
                code: 'ACP_RECOVERY_REQUIRED',
            }, { cause: error });
        }
        if (this.inMemoryRecoveryRequired.has(key))
            throw LlmError.fromFailure({
                message: 'ACP steering outcome requires explicit recovery before continuing',
                code: 'ACP_RECOVERY_REQUIRED',
            });
    }
    async unconfirmedSteering(key, provider) {
        const recovery = {
            dshSessionId: key,
            kind: 'outcome-unknown',
            cause: 'load-failed',
            detail: 'ACP steering acceptance could not be confirmed; inspect the Agent session before retrying',
            provider,
            updatedAt: Date.now(),
        };
        try {
            if (this.sidecar === undefined)
                throw new Error('ACP sidecar is unavailable');
            await this.sidecar.writeRecoveryState(recovery);
        }
        catch {
            this.remember(recovery);
        }
    }
    clear(sessionId) {
        this.inMemoryRecoveryRequired.delete(sessionId);
        this.inMemoryRecoveryStates.delete(sessionId);
    }
    closeAdmission() {
        this.inMemoryRecoveryRequired.clear();
    }
    /** In-memory fail-closed fallback exposed through the existing recovery snapshot seam. */
    fallback(sessionId) {
        const shared = this.executionOwners.getRecoveryFallback(sessionId);
        if (shared !== undefined)
            return shared;
        const retained = this.inMemoryRecoveryStates.get(sessionId);
        if (retained !== undefined)
            return retained;
        const updatedAt = this.inMemoryRecoveryRequired.get(sessionId);
        if (updatedAt === undefined)
            return undefined;
        return {
            dshSessionId: sessionId,
            kind: 'outcome-unknown',
            cause: 'load-failed',
            detail: 'ACP steering acceptance could not be confirmed; inspect the Agent session before retrying',
            updatedAt,
        };
    }
    async block(sessionId, state, binding, errorCode = 'ACP_RECONCILIATION_REQUIRED', userMessage = state.detail ?? 'ACP session requires recovery before another prompt') {
        const recovery = {
            dshSessionId: sessionId,
            ...state,
            ...(binding?.provider === undefined ? {} : { provider: binding.provider }),
            ...(binding?.agentSessionId === undefined ? {} : { acpSessionId: binding.agentSessionId }),
            ...(binding?.generation === undefined ? {} : { generation: binding.generation }),
            updatedAt: Date.now(),
        };
        try {
            if (this.sidecar === undefined)
                throw new Error('ACP sidecar is unavailable');
            await this.sidecar.writeRecoveryState(recovery);
        }
        catch (error) {
            this.remember(recovery);
            throw LlmError.fromFailure({
                message: `ACP recovery state could not be persisted: ${error instanceof Error ? error.message : String(error)}`,
                code: 'ACP_RECOVERY_STATE_UNAVAILABLE',
            });
        }
        throw LlmError.fromFailure({
            message: userMessage,
            code: errorCode,
        });
    }
    remember(state) {
        this.inMemoryRecoveryRequired.set(state.dshSessionId, state.updatedAt);
        this.inMemoryRecoveryStates.set(state.dshSessionId, state);
        this.executionOwners.setRecoveryFallback(state);
        try {
            this.controlsChanged?.(state.dshSessionId);
        }
        catch {
            /* the local gate remains authoritative if a UI subscriber fails */
        }
    }
    async restoreBinding(sessionId, runtime, binding, signal, verification) {
        if (runtime.restore === undefined)
            throw new Error('ACP runtime cannot restore the original session');
        const plans = stagePlanReplay(sessionId, binding, this.sidecar, this.sessionOf(sessionId));
        let replayUpdates = 0;
        let replayChars = 0;
        const method = await runtime.restore(verification === undefined ? binding : { ...binding, ...verification }, signal, (notification) => {
            plans.observe(notification);
            const { update } = notification;
            replayUpdates++;
            if ((update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') &&
                update.content.type === 'text')
                replayChars += update.content.text.length;
        });
        if (method === 'loaded' && !signal?.aborted)
            await plans.commit(this.warn);
        if (method === 'reused' && verification !== undefined)
            return;
        try {
            await this.sidecar?.append(SessionId(sessionId), {
                kind: 'replay-assessment',
                data: {
                    status: 'not-compared',
                    method,
                    detail: `ACP session ${method} (${String(replayUpdates)} staged updates, ${String(replayChars)} text characters)`,
                    acpSessionId: binding.agentSessionId,
                    generation: binding.generation,
                },
            });
        }
        catch (error) {
            // Audit storage cannot invalidate an already confirmed cancelled-session refresh.
            if (!runtime.lastRestoreRefreshedCancelledSession)
                throw error;
        }
    }
    assertHostIdle(sessionId, recoveryAction = false) {
        try {
            this.executionOwners.assertQuiescent(sessionId, recoveryAction);
        }
        catch (error) {
            throw LlmError.fromFailure({
                message: 'ACP Host tool execution is still active; wait for it to settle before recovery',
                code: 'ACP_RECOVERY_REQUIRED',
            }, { cause: error });
        }
    }
}
//# sourceMappingURL=profile-recovery.js.map