import assert from 'node:assert/strict'

// A request to continue an external conversation must never silently start an
// empty session. Restore through the same SDK path used for any cold binding.
// The adapter itself remains responsible for locking, controls, WAL and recovery.
export function patchNativeHistory(source) {
  const setup = 'const editedHistorySource = continuationSource !== undefined'
  assert.equal(source.split(setup).length, 2, 'ACP restore guard changed')
  source = source.replace(
    setup,
    `if (binding.executionHost === 'local' && binding.provider === 'acp-claude' &&
                        await self.hostRoot?.get('agentBridgeHistory', false)?.occupied(
                            binding.provider, binding.agentSessionId,
                            runtime.acpSessionId === binding.agentSessionId && !runtime.idleNativeProcessExited
                        )) throw LlmError.fromFailure({
                            code: 'ACP_NATIVE_SESSION_IN_USE',
                            message: '另一个 Claude Code 客户端正在使用原会话，请先在那边关闭。消息未发送。'
                        });
                    ${setup}`,
  )
  const before = 'await runtime.start(options.signal);'
  assert.equal(source.split(before).length, 2, 'ACP first-session admission changed')
  return source.replace(
    before,
    `if (!forceBlank && sessionKey.startsWith('session-bridge-native-')) {
                                const native = self.hostRoot?.get('agentBridgeHistory', false);
                                const id = self.executionHost() === 'local' && await native?.verify(
                                    sessionKey, options.provider, canonicalCwd, options.signal
                                );
                                if (!id) throw LlmError.fromFailure({
                                    code: 'ACP_NATIVE_SESSION_UNAVAILABLE',
                                    message: '原生会话已被占用、已更改或当前内核不可用，请关闭原客户端并核对工作区。消息未发送。'
                                });
                                try {
                                    await runtime.restore({ agentSessionId: id, requireFreshConfig: true }, options.signal);
                                } catch (error) {
                                    const code = codexRestoreIssue(error?.cause);
                                    const message = code && retryableRestoreMessage(error, hostLocale(self.hostRoot), true);
                                    if (message) throw LlmError.fromFailure({ code, message }, { cause: error });
                                    throw error;
                                }
                                if (runtime.acpSessionId !== id) throw LlmError.fromFailure({
                                    code: 'ACP_NATIVE_SESSION_MISMATCH',
                                    message: '未能确认恢复到原生会话，消息未发送。'
                                });
                                if (await native.occupied(options.provider, id, true)) throw LlmError.fromFailure({
                                    code: 'ACP_NATIVE_SESSION_IN_USE',
                                    message: '另一个 Claude Code 客户端已打开原会话，消息未发送。'
                                });
                            } else {
                                ${before}
                            }`,
  )
}
