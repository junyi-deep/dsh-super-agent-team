// Preview a small set of known commands before a connection exists. Live
// announcements replace previews entirely. Match the full original caption
// before translating, so a project command called "model" keeps its own help.
type Entry = [name: string, original: string, zh: string]
const catalog: Record<string, Entry[]> = {
  'acp-claude': [
    ['model', 'Set the AI model for Claude Code', '设置 Claude Code 使用的模型'],
    ['context', 'Show current context usage', '查看当前上下文用量'],
    ['compact', 'Free up context by summarizing the conversation so far', '总结对话并释放上下文空间'],
    ['effort', "Set the model's effort level", '设置模型推理强度'],
    ['output-style', 'List output styles or switch to one', '查看或切换输出风格'],
    ['config', 'Set a setting by key', '按键名修改设置'],
    [
      'debug',
      'Enable debug logging for this session and help diagnose issues',
      '开启当前会话的调试日志并诊断问题',
    ],
    ['init', 'Initialize a new CLAUDE.md file with codebase documentation', '根据项目生成 CLAUDE.md'],
  ],
  'acp-pi': [
    [
      'session',
      'Show session stats (messages, tokens, cost, session file)',
      '查看消息数、用量、费用和会话文件',
    ],
    ['compact', 'Manually compact the session context', '手动压缩会话上下文'],
    ['autocompact', 'Toggle automatic context compaction', '切换自动压缩上下文'],
    ['name', 'Set session display name', '修改会话名称'],
    ['export', 'Export session to an HTML file in the session cwd', '在当前目录导出会话为 HTML 文件'],
    ['changelog', 'Show pi changelog', '查看 Pi 更新记录'],
    [
      'steering',
      'Get/set pi steering message delivery mode (how queued steering messages are delivered)',
      '查看或设置引导消息的发送方式',
    ],
    [
      'follow-up',
      'Get/set pi follow-up message delivery mode (how queued follow-up messages are delivered)',
      '查看或设置后续消息的发送方式',
    ],
  ],
  'acp-codex': [
    ['skills', 'List available skills.', '列出当前可用技能'],
    ['status', 'Display session configuration and token usage.', '查看会话配置和用量'],
    [
      'review',
      'Review uncommitted changes, or review with custom instructions.',
      '审查未提交的更改或按自定义指令审查',
    ],
    ['review-branch', 'Review changes relative to a base branch.', '审查相对基准分支的更改'],
    ['review-commit', 'Review a specific commit.', '审查指定提交'],
    ['compact', 'Summarize conversation to avoid hitting the context limit.', '总结对话以释放上下文空间'],
    ['goal', 'Set a goal to keep pursuing.', '设置持续执行的目标'],
    ['rename', 'Rename the current session.', '重命名当前会话'],
  ],
}

// These are available only in some Codex versions or account types. Never
// advertise them before the live Agent has sent its command list.
const codexLive: Entry[] = [
  ['plan', 'Turn plan mode on.', '开启计划模式'],
  ['plan', 'Turn plan mode off.', '关闭计划模式'],
  ['mcp', 'Show the status of the MCP servers, or reconnect them.', '查看 MCP 服务状态，或重新连接'],
  [
    'logout',
    'Sign out of Codex. This option is available when you are logged in via ChatGPT.',
    '退出 Codex 的 ChatGPT 登录',
  ],
]
const hints = new Map([
  ['optional arguments', '可选参数'],
  ['optional custom instructions', '可选指令'],
  ['optional review instructions', '可选审查要求'],
  ['<optional custom summarization instructions>', '可选摘要要求'],
  ['[issue description]', '问题描述'],
  ['[style]', '风格'],
  ['<model>', '模型名'],
  ['<name>', '名称'],
  ['new name', '新名称'],
  ['branch name', '分支名'],
  ['commit sha', '提交哈希'],
  ['(no args to show) all | one-at-a-time', '留空查看，或填 all / one-at-a-time'],
])
export function builtins(provider: string) {
  return catalog[provider] ?? []
}

export function commandCaption(provider: string, name: string, description: string, inputHint?: string) {
  const matches = ([key, original]: Entry) => key === name && description === original
  const match =
    builtins(provider).find(matches) ?? (provider === 'acp-codex' ? codexLive.find(matches) : undefined)
  const codexHint =
    match &&
    provider === 'acp-codex' &&
    (name === 'goal' && inputHint === '[<objective>|clear|pause|resume]'
      ? '目标或 clear / pause / resume'
      : name === 'mcp' && inputHint === '[reconnect]'
        ? '可选 reconnect'
        : undefined)
  return {
    description: match?.[2] ?? description,
    inputHint: inputHint ? codexHint || hints.get(inputHint) || inputHint : undefined,
  }
}
