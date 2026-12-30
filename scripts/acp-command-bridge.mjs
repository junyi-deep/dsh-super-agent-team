// Versioned changes to the ACP adapter only. Keep ordinary ACP prompts and
// DSH tool authorization on their normal path. Never inspect generated text
// for a slash command. A direct, explicitly picked user command owns one turn.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DeferredWorkflows } from './acp-workflows.mjs'

// DSH's resume button starts a new turn with source "goal", not "user".
// Only the first step following the matching host resume event is eligible.
// The adapter still verifies the binding, dispatch key and disjoint input IDs.
export async function manualGoalResume(session, messages, proof) {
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

export function pickedCommand(messages) {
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

export function commandBlocks(text, content, directory, NotDispatched = Error) {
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

function replace(text, marker, replacement) {
  assert.equal(text.split(marker).length, 2, 'Unexpected ACP adapter source at ' + marker)
  return text.replace(marker, () => replacement)
}

// Claude can advertise models while signed out. Ask the running bridge, which
// sees the actual launch environment. Never read credentials or retain accounts.
export async function claudeSignedOut(connection, signal) {
  if (
    connection.agentInfo?.name !== '@agentclientprotocol/claude-agent-acp' ||
    connection.agentCapabilities?.auth?.status == null
  )
    return false
  const status = await connection.rpc(
    'auth/status',
    (agent) => agent.request('auth/status', {}),
    { signal },
    6500,
  )
  return status.state === 'unauthenticated'
}

// Build only in the plugin tree. build-standalone reuses these transforms for
// matching live installations. Never rewrite a third-party package on disk.
export async function buildCommandBridge(root, destination) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.name, '@zaimokuza/dsh-acp-adapter')
  assert.equal(manifest.version, '0.4.0-rc.1.4')
  const files = []
  async function rewrite(file, transform) {
    const key = 'lib/' + file + '.js'
    const target = join(destination, key)
    const text = await readFile(join(root, key), 'utf8')
    const next = transform(text)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, next)
    files.push(key)
  }
  // Only the bundled adapter owns these connections. A standalone adapter
  // without this extension keeps its own discovery and dispatch semantics.
  await rewrite('protocol/v1/connection', (text) => {
    text = replace(
      text,
      'export class AcpClientConnection {',
      `${claudeSignedOut.toString()}
export class AcpClientConnection {
    async satClaudeSignedOut(signal) {
        return claudeSignedOut(this, signal);
    }`,
    )
    return replace(
      text,
      'createdSessions.push(session.sessionId);',
      `createdSessions.push(session.sessionId);
                if (await conn.satClaudeSignedOut())
                    throw new AcpClientError('auth_required', 'Claude Code needs authentication');`,
    )
  })
  // Only enable the picker when the active adapter can guarantee native
  // delivery. A legacy standalone adapter can take precedence over ours.
  await rewrite('remote/service', (text) =>
    replace(text, "super(ctx, 'dshAcp');", "super(ctx, 'dshAcp');\n            this.satNativeCommands = 1;"),
  )
  await rewrite('host/composition/profile-adapter', (text) => {
    text = replace(
      text,
      "else if (!messages.some((message) => message.source.kind === 'user'))",
      "else if (!messages.some((message) => message.source.kind === 'user') && !(await manualGoalResume(session, messages, admissionProof)))",
    )
    text = replace(
      text,
      'export class AcpProfileAdapter extends LlmAdapter {',
      `${DeferredWorkflows.toString()}
export class AcpProfileAdapter extends LlmAdapter {
    satWorkflows = new DeferredWorkflows();`,
    )
    text = replace(
      text,
      '...view,\n            ...this.approvalReviewStatus(',
      `...this.satWorkflows.snapshot(session, this.runtimeForSession(sessionId), view),
            ...this.approvalReviewStatus(`,
    )
    text = replace(
      text,
      "if (session?.managedModelRoute?.(provider) && request.kind === 'config') {",
      `const workflow = this.profileId === 'claude' && request.kind === 'config' && request.id === 'ultracode';
        if (workflow && session?.facts.turnOpen) {
            requestSignal?.throwIfAborted();
            const runtime = this.runtimeForSession(sessionId);
            if (retry || (canWrite && !canWrite('option')) || this.closing || !session.identity ||
                !runtime || this.runtimeOwners.get(runtime) !== session.identity)
                throw LlmError.fromFailure({ message: 'Claude session changed', code: 'ACP_SESSION_OPTIONS_READ_ONLY' });
            this.satWorkflows.schedule(session, runtime, request.value);
            this.controlsChanged?.(sessionId);
            return this.agentSessionSnapshot(sessionId);
        }
        if (session?.managedModelRoute?.(provider) && request.kind === 'config') {`,
    )
    text = replace(
      text,
      'return {\n            ...(await this.sessionControls.setAgentSessionOption(sessionId, request, requestSignal, authorize)),',
      `const previous = workflow && this.satWorkflows.pending.get(session?.identity);
        const updated = await this.sessionControls.setAgentSessionOption(sessionId, request, requestSignal, authorize);
        if (previous && this.satWorkflows.pending.get(session.identity) === previous) {
            this.satWorkflows.pending.delete(session.identity);
            this.controlsChanged?.(sessionId);
        }
        return {
            ...updated,`,
    )
    // After model/effort reconciliation, before the durable dispatch guard.
    text = replace(
      text,
      'await self.persistRuntimeSnapshot(sessionKey, runtime);',
      `if (self.satWorkflows?.pending.has(session?.identity)) {
                        try {
                            await self.satWorkflows.apply(session, runtime, admissionProof?.turn, options.signal);
                        } finally {
                            self.controlsChanged?.(sessionKey);
                        }
                    }
                    await self.persistRuntimeSnapshot(sessionKey, runtime);`,
    )
    text = replace(
      text,
      'let validatedPrompt;',
      'let validatedPrompt;\n                const satCommand = pickedCommand(messages);',
    )
    text = replace(
      text,
      'projection: validatedPrompt.projection,',
      'satCommand,\n                    projection: validatedPrompt.projection,',
    )
    text = replace(text, 'promptSystem !== undefined)', '!satCommand && promptSystem !== undefined)')
    text = replace(
      text,
      'const promptResult = runtime.prompt(prompt,',
      `if (satCommand && historyNotice) throw Object.assign(new AcpPromptNotDispatchedError(), { message: '请先完成会话交接再发送内核命令。' });
                const promptResult = runtime.prompt(prompt,`,
    )
    return manualGoalResume.toString() + '\n' + pickedCommand.toString() + '\n' + text
  })
  await rewrite('runtime/session/session-runtime', (text) => {
    // A saved route or an already-open picker can outlive the discovery
    // result. Only the pre-dispatch path can safely mark the input unsent.
    text = replace(
      text,
      'const promptToolSnapshots = new Map();',
      `if (connection.satClaudeSignedOut && !connection.satCheckedAuth) {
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
            const promptToolSnapshots = new Map();`,
    )
    // Do not mark generated prefixes as delivered: the next regular turn
    // still needs its system, runtime, skill catalog and MCP instructions.
    text = replace(
      text,
      'const blocks = [...context, ...candidate.content];',
      `const command = promptOptions.satCommand;
                    // Pi and some other clients publish after session/new resolves.
                    for (let wait = 0; command && !this.nativeCommands && wait < 40; wait++) {
                        if (setupSignal.aborted || connection.isClosed || this.connection !== connection)
                            throw new AcpPromptNotDispatchedError();
                        await new Promise(resolve => setTimeout(resolve, 25));
                    }
                    const blocks = command ? commandBlocks(command, content, this.nativeCommands, AcpPromptNotDispatchedError) : [...context, ...candidate.content];`,
    )
    text = replace(
      text,
      'blocks.splice(context.length, 0, ...reasons);',
      `if (command && reasons.length) throw Object.assign(new AcpPromptNotDispatchedError(), { message: '请先在普通对话处理上次的权限反馈。' });
                            blocks.splice(context.length, 0, ...reasons);`,
    )
    text = replace(
      text,
      '                        candidate.confirm();\n                        this.completedForkPoint',
      `                        if (command) this.modelProjection = undefined;
                        else candidate.confirm();
                        this.completedForkPoint`,
    )
    text = replace(
      text,
      'this.deliveredMcpInstructions = instructions;',
      'if (!command) this.deliveredMcpInstructions = instructions;',
    )
    return commandBlocks.toString() + '\n' + text
  })
  await rewrite('host/composition/llm-stub', (text) => {
    // Transient failures may reuse a known catalog. Explicit sign-out revokes it.
    text = replace(
      text,
      'const failure = acpProbeFailure(error, config);',
      `const failure = acpProbeFailure(error, config);
            if (failure.kind === 'auth_required' && this.lastGoodCatalog.get(provider)?.key === key)
                this.lastGoodCatalog.delete(provider);`,
    )
    // An OpenCode probe reports reasoning values for a single model. Do not
    // synthesize a default such as "none" for models which never offered it.
    return replace(
      text,
      'this.lastGoodCatalog.set(provider, {\n                key,',
      `const probed = probe.agentInfo?.name === 'OpenCode' && entry.result.modelConfigOptions === undefined
                ? acpModelConfigOption(entry.result.configOptions)?.currentValue : undefined;
            this.lastGoodCatalog.set(provider, {
                key,
                ...(probed ? { modelConfigOptions: { [probed]: entry.result.configOptions } } : {}),`,
    )
  })
  await rewrite('domain/subagent/external-delegation', (text) => {
    const marker = '            const nextChars = (pending.resultChars ?? 0) + chunk.length;'
    if (text.includes('pending.hasClaudeText')) return text
    return replace(
      text,
      marker,
      `            // Suppress only the exact Claude tool handback of a streamed child reply.
            if (update.content?.type === 'text') {
                if (record(update._meta?.claudeCode))
                    pending.hasClaudeText = true;
                else if (pending.hasClaudeText && update._meta?.claudeCode === undefined &&
                    typeof update.messageId === 'string' &&
                    (/^toolu?_/.test(update.messageId) || update.messageId.endsWith(':handback')) &&
                    pending.resultChars === chunk.length && pending.resultChunks?.join('') === chunk)
                    return undefined;
            }
` + marker,
    )
  })
  return files
}
