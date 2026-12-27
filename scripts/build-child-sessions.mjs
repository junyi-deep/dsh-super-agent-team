// Narrow, version-checked changes to the pinned ACP dependency. Preserve its
// projection transaction, review revocation and launch/disposal ownership.
import assert from 'node:assert/strict'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

function replace(source, needle, next) {
  assert.equal(source.split(needle).length, 2, 'Unexpected ACP child-session boundary: ' + needle)
  return source.replace(needle, next)
}

function range(source, from, to, next) {
  const i = source.indexOf(from),
    j = source.indexOf(to, i + from.length)
  assert(i !== -1 && j !== -1)
  return replace(source, source.slice(i, j), next)
}

function connection(text) {
  text = replace(text, "const CLAUDE_NATIVE_SUBAGENT_CAPABILITY = 'nativeSubagentSessions';", '')
  text = range(text, '/** Preserve standard ACP notifications', '/**\n * 会话清理类 RPC', '')
  text = replace(text, '    enableClaudeDraftSubagents;', '    bridgeChildren;')
  text = replace(
    text,
    'this.enableClaudeDraftSubagents = options.enableClaudeDraftSubagents === true;',
    'this.bridgeChildren = options.bridgeChildren;',
  )
  text = range(
    text,
    '// Claude AIR uses its own lifecycle.',
    '\n                    },\n                    clientInfo:',
    '...(this.bridgeChildren ? { subagents: {} } : {}),',
  )
  text = range(
    text,
    '        if (this.enableClaudeDraftSubagents &&',
    "        app.onNotification('session/update'",
    '',
  )
  text = replace(
    text,
    ".onRequest('session/request_permission', ({ params }) => {",
    `.onRequest('session/request_permission', ({ params, signal }) => {
            const owner = this.bridgeChildren?.requestRoot(params.sessionId) ?? params.sessionId;`,
  )
  text = replace(
    text,
    '!this.activeSessionIds.has(params.sessionId) ||\n                !this.activePromptSessionIds.has(params.sessionId)',
    '!this.activeSessionIds.has(owner) ||\n                !this.activePromptSessionIds.has(owner)',
  )
  text = replace(
    text,
    'return this.observePermissionCheck(params.sessionId, () => handler(params));',
    'return this.observePermissionCheck(owner, () => handler(params, signal));',
  )
  text = replace(
    text,
    ".onRequest('elicitation/create', ({ params }) => {",
    ".onRequest('elicitation/create', ({ params, signal }) => {",
  )
  text = replace(
    text,
    'if (!this.hostOperationsAllowed() || (sessionId !== undefined && !this.activeSessionIds.has(sessionId)))',
    `const owner = this.bridgeChildren?.requestRoot(sessionId) ?? sessionId;
            if (!this.hostOperationsAllowed() || (owner !== undefined && !this.activeSessionIds.has(owner)) ||
                (owner !== sessionId && !this.activePromptSessionIds.has(owner)))`,
  )
  return replace(
    text,
    'return this.observePermissionCheck(sessionId, () => handler(params));',
    'return this.observePermissionCheck(owner, () => handler(params, signal));',
  )
}

function runtime(text) {
  text = replace(
    text,
    '...(this.options.enableClaudeDraftSubagents === true ? { enableClaudeDraftSubagents: true } : {}),',
    'bridgeChildren: this.options.bridgeChildren,',
  )
  text = replace(
    text,
    'this.restoringSessionId = binding.agentSessionId;',
    `$&
        this.options.bridgeChildren?.begin(connection, binding.agentSessionId);`,
  )
  text = replace(
    text,
    'this.promptToolSnapshots = promptToolSnapshots;',
    `$&
            this.options.bridgeChildren?.startPrompt(connection, sessionId, this.promptOrdinal);`,
  )
  text = replace(
    text,
    'this.promptActive = false;',
    `$&
                    this.options.bridgeChildren?.endPrompt();`,
  )
  text = replace(
    text,
    'async closeResources(connection, lease, launch, connectionAbort) {',
    `$&
        this.options.bridgeChildren?.close(connection);`,
  )
  text = replace(
    text,
    'const cursor = notification.update;',
    `const children = this.options.bridgeChildren;
                if (children?.connection === connection)
                    children.accept(notification, this.restoringSessionId !== undefined);
                $&`,
  )
  // Keep the exact upstream sparse-tool snapshot and revocation code. The
  // same id on the parent and two children represents three distinct calls.
  const start = text.indexOf(
    '            const snapshots = this.promptToolSnapshots;\n            if (snapshots !== undefined) {',
  )
  const end = text.indexOf("\n        }\n        if (update.sessionUpdate === 'config_option_update')", start)
  assert(start > 0 && end > start)
  const body = text.slice(start, end)
  text = replace(text, body, '            this.observeBridgeTool(this.promptToolSnapshots, update);')
  text = replace(
    text,
    '    applyUpdate(notification) {',
    `    observeBridgeTool(snapshots, update) {
${body.slice(body.indexOf('\n') + 1)}
    }
    applyUpdate(notification) {
        const child = this.options.bridgeChildren?.child(notification.sessionId);
        if (child && this.promptActive && (notification.update.sessionUpdate === 'tool_call' || notification.update.sessionUpdate === 'tool_call_update'))
            this.observeBridgeTool(child.snapshots, notification.update);`,
  )
  text = replace(
    text,
    'onPermissionRequest: async (params) => {',
    'onPermissionRequest: async (params, transportSignal) => {',
  )
  text = replace(
    text,
    'return await this.handlePermissionRequest(params);',
    `const check = () => this.handlePermissionRequest(params, transportSignal);
                            const children = this.options.bridgeChildren;
                            return await (children ? children.requesting(params.sessionId, check) : check());`,
  )
  text = replace(
    text,
    'async handlePermissionRequest(params) {',
    `async handlePermissionRequest(params, transportSignal) {
        const child = this.options.bridgeChildren?.child(params.sessionId);`,
  )
  text = replace(
    text,
    'if (!this.promptActive || this.sessionId === undefined || params.sessionId !== this.sessionId)',
    'if (!this.promptActive || this.sessionId === undefined || (!child && params.sessionId !== this.sessionId))',
  )
  text = replace(
    text,
    'const signal = this.permissionSignal();\n        if (isAborted(signal))',
    `const signal = AbortSignal.any([this.permissionSignal(), child?.lifetime.signal, transportSignal].filter(Boolean));
        if (isAborted(signal))`,
  )
  text = replace(
    text,
    'const snapshots = this.promptToolSnapshots;\n        return resolvePromptPermission(params, {',
    `const snapshots = child?.snapshots ?? this.promptToolSnapshots;
        return resolvePromptPermission(params, {
            bridgeChild: child !== undefined,`,
  )
  text = replace(
    text,
    'isCurrent: (input) => this.promptActive && this.promptToolSnapshots === snapshots &&',
    `isCurrent: (input) => this.promptActive && (child ? !signal.aborted : this.promptToolSnapshots === snapshots) &&`,
  )
  text = replace(
    text,
    'onElicitationRequest: async (params) => {\n                        let signal = this.permissionSignal();',
    `onElicitationRequest: async (params, transportSignal) => {
                        const child = this.options.bridgeChildren?.child(params.sessionId);
                        let signal = AbortSignal.any([this.permissionSignal(), child?.lifetime.signal, transportSignal].filter(Boolean));`,
  )
  text = replace(
    text,
    "const toolCall = scope.sessionId !== this.sessionId || typeof scope.toolCallId !== 'string'",
    `const snapshots = child?.snapshots ?? this.promptToolSnapshots;
                        const toolCall = (!child && scope.sessionId !== this.sessionId) || typeof scope.toolCallId !== 'string'`,
  )
  text = replace(
    text,
    ': this.promptToolSnapshots?.get(scope.toolCallId);',
    ': snapshots?.get(scope.toolCallId);',
  )
  text = replace(
    text,
    'this.promptToolSnapshots?.get(toolCall.toolCallId) === toolCall',
    'snapshots?.get(toolCall.toolCallId) === toolCall',
  )
  text = replace(
    text,
    'const response = await raceAbort(this.options.onElicitationRequest(params, signal, hostToolName,',
    'const check = () => raceAbort(this.options.onElicitationRequest(params, signal, hostToolName,',
  )
  return replace(
    text,
    "return decisionCurrent() ? response : { action: 'cancel' };",
    `const response = await (child ? this.options.bridgeChildren.requesting(params.sessionId, check) : check());
                            $&`,
  )
}

// Reuse the adapter's projection transaction for child results which arrive
// after the root prompt returned, without retaining a stopped DSH turn.
function publishBackground(sessionKey, runtime, context, delegations) {
  const owner = this.sessionOf(sessionKey)
  if (
    !owner ||
    !this.projectExternalDelegation ||
    this.runtimeForSession(sessionKey) !== runtime ||
    this.runtimeOwners.get(runtime) !== (owner.identity ?? owner) ||
    runtime.acpSessionId !== context.rootAcpSessionId
  )
    return
  this.startExternalProjection(() =>
    this.projectExternalDelegation(async (project) => {
      for (const delegation of delegations) {
        const parent = delegation.parentProjection()
        if (delegation.depth > 1 && !parent) continue
        const id = await project(delegation, {
          ...context,
          parentDshSessionId: parent ?? sessionKey,
          parentDelegationDepth: context.parentDelegationDepth + delegation.depth - 1,
        })
        if (id) delegation.projected(id)
      }
    }),
  )
}

// Injected into external-projector.js. A nested one-shot parent is not a live
// session. listDescendants follows parent catalog events, never header links.
// Authenticate its entire original transcript, append just the verified edge
// and leave every preceding event and digest untouched.
async function publishColdChild(storage, persistence, header, label) {
  const parentId = header.parentSession
  const [record] = await storage.activitySnapshot(parentId, 1, {
    ownerDshSessionId: parentId,
    promptAnchorMessageId: EXTERNAL_SUBAGENT_ACTIVITY_ANCHOR,
  })
  const expected = record && storedProjection(record)?.expected
  if (
    !expected ||
    record.status !== 'completed' ||
    expected.header.id !== parentId ||
    header.cwd !== expected.header.cwd ||
    header.delegationDepth !== expected.header.delegationDepth + 1
  )
    throw new Error('ACP_SUBAGENT_PARENT_NOT_DURABLE')
  const writer = await persistence.open(parentId, 'write')
  try {
    const { events } = await writer.read()
    if (!sameProjection({ meta: writer.header, events }, expected))
      throw new Error('ACP_SUBAGENT_PROJECTION_CONFLICT')
    if (events.some((event) => event.type === 'subagent/catalog' && event.data.childId === header.id)) return
    const catalog = {
      type: 'subagent/catalog',
      seq: SessionSeq(events.length),
      time: Date.now(),
      data: { version: 0, childId: header.id, childCreatedAt: header.createdAt, mode: 'one-shot', label },
    }
    validateSessionLog(writer.header, [...events, catalog], SessionLogOffset(0))
    await writer.append([catalog])
    await writer.flush()
  } finally {
    await writer[Symbol.asyncDispose]()
  }
}

function projector(text) {
  text = replace(
    text,
    'return canonical(existing.events) === canonical(expected.events);',
    `const end = expected.events.length;
    if (canonical(existing.events.slice(0, end)) !== canonical(expected.events)) return false;
    if (existing.events.length === end) return true;
    if (end !== 7 || expected.events[6]?.type !== 'turn/end') return false;
    validateSessionLog(expected.header, existing.events, SessionLogOffset(0));
    return existing.events.slice(end).every(event => event.type === 'subagent/catalog' &&
        event.data?.version === 0 && event.data.mode === 'one-shot' &&
        /^session-dsh-acp-[0-9a-f]{32}$/.test(event.data.childId));`,
  )
  return text + '\nexport ' + publishColdChild.toString() + '\n'
}

function profile(text) {
  text = publishBackground.toString() + '\n' + text
  text = replace(
    text,
    'self.startExternalProjection(projectAfterFinish);',
    `$&
                        if (committedBinding && runtime.options?.bridgeChildren) {
                            runtime.options.bridgeChildren.afterPrompt(publishBackground.bind(self, sessionKey, runtime, {
                                profileId: self.profileId,
                                bindingGeneration: committedBinding.generation,
                                rootAcpSessionId: committedBinding.agentSessionId,
                                parentCwd: self.canonicalCwd(session?.header?.cwd),
                                parentDelegationDepth: session?.header?.delegationDepth ?? 0,
                            }));
                        }`,
  )
  text = 'import { ChildSessions } from "../subagent/bridge-children.mjs";\n' + text
  text = replace(
    text,
    'diagnosticDshSessionId: sessionId,',
    `$&
            ...((runtime === 'claude' || runtime === 'codex') && {
                bridgeChildren: new ChildSessions(sessionId, runtime, this.sidecar),
            }),`,
  )
  text = replace(
    text,
    'const childSessionId = await project(delegation, {',
    `const parentProjection = delegation.parentProjection?.();
                                        if (delegation.depth > 1 && !parentProjection) continue;
                                        $&`,
  )
  text = replace(
    text,
    'parentDshSessionId: sessionKey,\n                                            // Child transcript',
    `parentDshSessionId: parentProjection ?? sessionKey,
                                            // Child transcript`,
  )
  text = replace(
    text,
    '...(session?.header?.delegationDepth === undefined\n                                                ? {}\n                                                : { parentDelegationDepth: session.header.delegationDepth }),',
    'parentDelegationDepth: (session?.header?.delegationDepth ?? 0) + (delegation.depth ?? 1) - 1,',
  )
  return replace(
    text,
    'if (childSessionId !== undefined) {\n                                            activities.scheduleActivity({',
    `if (childSessionId !== undefined) {
                                            delegation.projected?.(childSessionId);
                                            activities.scheduleActivity({`,
  )
}

function registry(text) {
  text = 'import { publishColdChild } from "../subagent/external-projector.js";\n' + text
  text = replace(
    text,
    'await publishChild(header, label);',
    `if (header.parentSession?.startsWith('session-dsh-acp-') && !sessionStore.get(header.parentSession))
                        await publishColdChild(sidecar, persistence, header, label);
                    else
                        $&`,
  )
  text = 'import { childService } from "../subagent/bridge-children.mjs";\n' + text
  text = replace(
    text,
    'const profileAdapters = new Map();',
    `$&
    ctx.provide('agentBridgeChildren', childService(profileAdapters, sidecar));`,
  )
  return replace(
    text,
    'const parent = store.get(context.parentDshSessionId);',
    `$&
                                    if (!parent && observation.depth > 1 && context.parentDshSessionId === observation.parentProjection?.()) {
                                        // A committed one-shot need not be loaded into the live store.
                                        // Check its durable identity and depth, never synthesize a parent.
                                        const result = await project(observation, {
                                            ...context,
                                            flushParent: async () => {
                                                const header = (await projector.persistence.stat(context.parentDshSessionId))?.header;
                                                return header?.origin === 'subagent' && header.id === context.parentDshSessionId &&
                                                    header.cwd === context.parentCwd && header.delegationDepth === context.parentDelegationDepth;
                                            },
                                        });
                                        return result?.childSessionId;
                                    }`,
  )
}

export async function buildChildSessions(dest) {
  const rewrite = async (name, modify) => {
    const file = join(dest, 'lib', name + '.js')
    await writeFile(file, modify(await readFile(file, 'utf8')))
  }
  await copyFile(
    new URL('./acp-child-sessions.mjs', import.meta.url),
    join(dest, 'lib/host/subagent/bridge-children.mjs'),
  )
  await rewrite('protocol/v1/connection', connection)
  await rewrite('runtime/session/session-runtime', runtime)
  await rewrite('runtime/session/prompt-permission', (text) =>
    replace(
      text,
      'humanOnly: isOpenCodeChildPermission(',
      'humanOnly: scope.bridgeChild === true || isOpenCodeChildPermission(',
    ),
  )
  await rewrite('host/subagent/external-projector', projector)
  await rewrite('host/composition/profile-adapter', profile)
  await rewrite('host/composition/installed-profile-registry', registry)
  await rewrite('host/composition/turn-activities', (text) => {
    text = replace(
      text,
      'const update = notification.update;',
      `$&
        if (runtime.options?.bridgeChildren && (notification.sessionId !== runtime.acpSessionId ||
            ['subagent_update','session_message','session_message_chunk'].includes(update.sessionUpdate))) return;`,
    )
    text = replace(
      text,
      'const delegation = delegationNormalizer.acceptNotification(notification, observedAt);',
      'const delegation = runtime.options?.bridgeChildren ? undefined : delegationNormalizer.acceptNotification(notification, observedAt);',
    )
    return replace(
      text,
      'const finishExternalDelegations = () => {',
      `$&
        if (runtime.options?.bridgeChildren && !externalDelegations.length)
            externalDelegations.push(...runtime.options.bridgeChildren.projections(true));`,
    )
  })
}
