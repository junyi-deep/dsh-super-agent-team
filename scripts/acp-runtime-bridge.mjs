// Keep DSH in charge of admitting and recording every message. Both pinned
// agents implement atomic refusal of an idle steer but omit that detail in
// initialize. Enabling steering without also sending the opt-in can start an
// unowned prompt and cause DSH to send the same message a second time.
import assert from 'node:assert/strict'
import { reserveSteering } from './acp-recovery.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function advertiseAtomicSteering(source) {
  assert.match(source, /params\._meta\?\.steering\?\.idleBehavior === "promptRequired"/)
  assert.match(source, /outcome: "promptRequired", reason: "noRunningTurn"/)
  assert.match(source, /outcome: "injected"/)
  const capability = /steering:\s*\{\s*supported: true,?\s*\}/g
  assert.equal(source.match(capability)?.length, 1, 'Unexpected steering capability declaration')
  return source.replace(capability, 'steering: { supported: true, idleBehavior: "promptRequired" }')
}

export function turnOutcome(dispatched, response) {
  if (!dispatched) return 'idle'
  if (response?.stopReason === 'cancelled') return 'cancelled'
  return response?.stopReason ? 'finished' : 'unknown'
}

export function compactionStatus(previous, update) {
  if (update.sessionUpdate !== 'compaction_update') return previous
  if (update.status === 'in_progress') return 'running'
  if (update.status === 'completed') return 'completed'
  if (update.status === 'cancelled' || update.status === 'failed') return 'failed'
  return previous
}

// Compaction is a control operation. The terminal ACP status is its receipt.
// Neither automatic compaction nor a summary chunk answers a user's prompt.
export function compactReceipt(command, response, status, locale) {
  if (
    !/^\/compact(?:\s|$)/.test(command ?? '') ||
    response?.stopReason !== 'end_turn' ||
    status !== 'completed'
  )
    return
  return !locale || locale === 'auto' || locale.startsWith('zh')
    ? '已压缩当前会话的上下文。'
    : 'Context compacted for this session.'
}

// A passive read never creates or resumes an agent session. Keep only state
// codes on an evicted runtime. In particular, no content, IDs or token costs.
export function runtimeView(adapter, sid) {
  const session = adapter?.sessionOf(sid)
  const owner = session?.identity ?? session
  if (!owner) return null
  const runtime = adapter.runtimeForSession(sid)
  if (!runtime) return adapter.satLastTurns?.get(owner) ?? null
  if (adapter.runtimeOwners.get(runtime) !== owner) return null
  const { used, size } = runtime.contextUsage ?? {}
  const live = runtime.connection?.isTransportAvailable === true && !runtime.cancelledSessionRefreshPending
  const turn = runtime.promptActive
    ? runtime.promptSignal?.aborted
      ? 'stopping'
      : 'running'
    : (runtime.satTurn ?? 'idle')
  return {
    turn,
    followup: runtime.satFollowup ?? 'none',
    steering: live && runtime.canSteer === true && turn !== 'stopping' && !runtime.activeReview?.satCommand,
    compact:
      live && !!runtime.nativeCommands?.commands.some((c) => c.name === 'compact' || c.name === '/compact'),
    ...(Number.isSafeInteger(size) && size > 0 && Number.isSafeInteger(used) && used >= 0
      ? { usage: { used, size } }
      : {}),
    ...(runtime.satCompaction && { compaction: runtime.satCompaction }),
  }
}

function replace(text, anchor, patch) {
  assert.equal(text.split(anchor).length, 2, 'Unexpected ACP runtime: ' + anchor)
  return text.replace(anchor, patch)
}

export async function buildRuntimeBridge(dest) {
  const rewrite = async (file, patch) => {
    const path = join(dest, 'lib', file + '.js')
    await writeFile(path, patch(await readFile(path, 'utf8')))
  }
  await rewrite('protocol/v1/connection', (text) => {
    text = replace(
      text,
      'onDispatch?.();',
      "if (onDispatch?.() === false) return Promise.resolve({ outcome: 'promptRequired' });",
    )
    text = replace(
      text,
      "agent.request('_session/steering', { sessionId, prompt })",
      "agent.request('_session/steering', { sessionId, prompt, _meta: { steering: { idleBehavior: 'promptRequired' } } })",
    )
    return replace(
      text,
      '...(this.enableSessionCursors ? { session: { cursors: {} } } : {}),',
      'session: { compaction: {}, ...(this.enableSessionCursors ? { cursors: {} } : {}) },',
    )
  })
  await rewrite('runtime/session/session-runtime', (text) => {
    text = replace(
      text,
      'const result = await this.connection.steer(this.sessionId, candidate.content, onDispatch);',
      `let result;
        this.satFollowup = 'injecting';
        try {
            result = await this.connection.steer(this.sessionId, candidate.content, onDispatch);
            this.satFollowup = result;
        } catch (error) {
            this.satFollowup = error?.remoteRequestSent === false ? 'none' : 'unknown';
            throw error;
        }`,
    )
    text = replace(
      text,
      'this.promptActive = true;',
      `this.satFollowup = 'none';
            this.satTurn = 'idle';
            this.satManualCompaction = undefined;
            if (this.satCompaction !== 'running') this.satCompaction = undefined;
            $&`,
    )
    text = replace(
      text,
      'stopWatching();',
      `$&
                this.satTurn = turnOutcome(remoteTurnMayHaveStarted, promptResponse);
                if (this.satCompaction === 'running' && this.satTurn !== 'finished')
                    this.satCompaction = 'failed';`,
    )
    text = replace(
      text,
      "if (update.sessionUpdate === 'usage_update') {",
      `this.satCompaction = compactionStatus(this.satCompaction, update);
        if (this.promptActive && this.activeReview?.satCommand)
            this.satManualCompaction = compactionStatus(this.satManualCompaction, update);
        $&`,
    )
    return turnOutcome.toString() + '\n' + compactionStatus.toString() + '\n' + text
  })
  // The summary is private model context, not an activity log entry.
  await rewrite('host/composition/notification-activities', (text) =>
    replace(
      text,
      "if (type === 'cursor_update' ||",
      "if (type === 'compaction_update' || type === 'compaction_summary_chunk' || type === 'cursor_update' ||",
    ),
  )
  await rewrite('host/composition/profile-adapter', (text) => {
    // A picked slash command must go through the guarded command dispatcher,
    // never through a generic steering prompt assembled with system prefixes.
    text = replace(
      text,
      'steeringReferences = admitSessionReferences(self.hostRoot, sessionKey, nextMessages);',
      `if (satCommand || pickedCommand(nextMessages)) return false;
                        $&`,
    )
    text = replace(
      text,
      'const previousAnchor = currentAnchor;',
      `if (remoteSettled || promptSignal.aborted || !self.sidecar ||
                                !reserveSteering(self.sidecar, sessionKey, dispatchKey, options.provider, nextProof))
                            return false;
                        $&`,
    )
    text = replace(
      text,
      "const finalReason = responseFinish.kind === 'stop' &&",
      `if (!visibleContentEmitted && !hasFailedTool && !delegationBlock && !interruptedForInput &&
                            !promptSignal.aborted && !options.signal?.aborted && anchored) {
                            const receipt = compactReceipt(satCommand, response, runtime.satManualCompaction, responseLocale);
                            if (receipt) {
                                noteVisibleResponse({ anchor: currentAnchor, seq: ++responseObservationSeq });
                                reply.text(receipt);
                            }
                        }
                        $&`,
    )
    text = replace(
      text,
      'async releaseRuntime(key, runtime) {',
      `$&
        const owner = this.runtimeOwners.get(runtime);
        if (owner && this.runtimes.get(key) === runtime) {
            this.satLastTurns ??= new WeakMap();
            this.satLastTurns.delete(owner);
            if (runtime.satTurn === 'cancelled' || runtime.satTurn === 'unknown' || runtime.satFollowup === 'unknown')
                this.satLastTurns.set(owner, {
                    turn: runtime.satTurn ?? 'unknown', followup: runtime.satFollowup ?? 'none',
                    steering: false, compact: false,
                });
        }`,
    )
    return reserveSteering.toString() + '\n' + compactReceipt.toString() + '\n' + text
  })
  await rewrite('host/composition/installed-profile-registry', (text) => {
    text = replace(
      text,
      'return { ...view, interruptedMessageId: proof.anchorMessageId };',
      `return { ...view, interruptedMessageId: proof.acceptedMessageIds.includes(proof.steeringAnchor)
                                ? proof.steeringAnchor : proof.anchorMessageId };`,
    )
    return (
      runtimeView.toString() +
      '\n' +
      replace(
        text,
        'const profileAdapters = new Map();',
        `$&
    ctx.provide('agentBridgeRuntime', {
        read(sid, provider) {
            const profile = acpAgentIdFromRoute(provider);
            return profile === undefined ? null : runtimeView(profileAdapters.get(profile), sid);
        }
    });`,
      )
    )
  })
}
