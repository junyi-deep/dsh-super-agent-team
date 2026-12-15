// Versioned changes to the ACP adapter only. Keep ordinary ACP prompts and
// DSH tool authorization on their normal path. Never inspect generated text
// for a slash command. A direct, explicitly picked user command owns one turn.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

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

// Build only in the plugin tree. build-standalone reuses these transforms for
// matching live installations. Never rewrite a third-party package on disk.
export async function buildCommandBridge(root, destination) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.name, '@zaimokuza/dsh-acp-adapter')
  assert(['0.3.0-rc.1.5', '0.3.0-rc.2.2'].includes(manifest.version))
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
  // Only enable the picker when the active adapter can guarantee native
  // delivery. A legacy standalone adapter can take precedence over ours.
  await rewrite('remote/service', (text) =>
    replace(text, "super(ctx, 'dshAcp');", "super(ctx, 'dshAcp');\n            this.satNativeCommands = 1;"),
  )
  await rewrite('host/composition/profile-adapter', (text) => {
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
    return pickedCommand.toString() + '\n' + text
  })
  await rewrite('runtime/session/session-runtime', (text) => {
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
    // An OpenCode probe reports reasoning values for a single model. Do not
    // synthesize a default such as "none" for models which never offered it.
    return replace(
      text,
      'this.lastGoodCatalog.set(provider, {',
      `const probed = probe.agentInfo?.name === 'OpenCode' && entry.result.modelConfigOptions === undefined
                ? acpModelConfigOption(entry.result.configOptions)?.currentValue : undefined;
            this.lastGoodCatalog.set(provider, {
                ...(probed ? { modelConfigOptions: { [probed]: entry.result.configOptions } } : {}),`,
    )
  })
  await rewrite('domain/subagent/external-delegation', (text) => {
    const marker = '                // Keep the existing presentation budget before redaction.'
    if (text.includes('pending.hasClaudeText')) return text
    return replace(
      text,
      marker,
      `                // Suppress only the exact Claude tool handback of a streamed child reply.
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
