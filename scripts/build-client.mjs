import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { codexRestoreMessage } from './acp-recovery.mjs'

// Reuse the published DSH module, permission checks and RPC identities.
const require = createRequire(import.meta.url)
async function adapterClient(pkg) {
  const { allowNextWorkflow } = await import('./acp-workflows.mjs')
  const upstream = require('@zaimokuza/dsh-acp-adapter/package.json')
  const root = require('../package.json')
  assert.equal(upstream.version, root.devDependencies[upstream.name])
  for (const field of ['inject', 'external']) {
    for (const id of upstream.dsh.client[field]) assert(pkg.dsh.client[field].includes(id), id)
  }
  const source = await readFile(require.resolve('@zaimokuza/dsh-acp-adapter/client'), 'utf8')
  const wrapper =
    /^window\.__ModuleLoader__\.load\((\{[\s\S]*\})\);\s*(?:\/\/# sourceMappingURL=.*)?\s*$/.exec(source)
  assert(wrapper, 'Unexpected ACP client module format')
  function replaceOnce(text, before, after) {
    assert.equal(text.split(before).length, 2, 'Unexpected ACP client binding: ' + before)
    return text.replace(before, after)
  }
  const bound = replaceOnce(
    wrapper[1],
    'const ACP_SETTINGS_NS = "dsh-acp-adapter"',
    'const ACP_SETTINGS_NS = "sat-acp"',
  )
  let adapter = replaceOnce(bound, 'key: "@zaimokuza/dsh-acp-adapter"', 'key: ' + JSON.stringify(pkg.name))
  // DSH scopes the bundled styles to Bridge. Menus and modals portal into
  // document.body, so their owner must agree with the actual client package.
  // Keep the upstream Typert package and all of its RPC identities intact.
  adapter = replaceOnce(
    adapter,
    'const adapterPackage = "@zaimokuza/dsh-acp-adapter"',
    'const adapterPackage = ' + JSON.stringify(pkg.name),
  )
  for (const target of ['overlay', 'card']) {
    adapter = replaceOnce(
      adapter,
      'owner !== "@zaimokuza/dsh-acp-adapter" || !' + target,
      'owner !== adapterPackage || !' + target,
    )
  }
  for (const [before, after] of [
    [
      '发送新消息或在可用时选择“继续发送队列”，会尝试重连原会话，不会重发上次请求。',
      '发送新消息、手动恢复目标或在可用时选择“继续发送队列”，会尝试重连原会话，不会重发上次请求。',
    ],
    ['已接回原 Agent 会话，可以直接发送新消息。', '已接回原 Agent 会话，可以发送新消息或手动恢复目标。'],
    [
      'Send a new message or, if available, select “Resume queue” to try reconnecting without resending the last request.',
      'Send a new message, manually resume a goal or, if available, select “Resume queue” to try reconnecting without resending the last request.',
    ],
    [
      'Reconnected to the original Agent session. You can send a new message.',
      'Reconnected to the original Agent session. You can send a new message or manually resume a goal.',
    ],
  ]) {
    adapter = replaceOnce(adapter, before, after)
  }
  // Recovery details can contain process output. Only promote the bridge's
  // literal, pre-reviewed setup hints from diagnostics into the chat dock.
  const safeHints = [
    'thread_active_writer',
    'model_provider_mismatch',
    'model_provider_not_configured',
    'model_provider_policy_conflict',
  ].flatMap((reason) =>
    ['zh', 'en'].map((locale) => codexRestoreMessage({ code: -32600, data: { reason } }, locale, false)),
  )
  adapter = replaceOnce(
    adapter,
    'const reason = recoveryText(t, recovery);',
    `const publicHint = value => ${JSON.stringify(safeHints)}.find(hint => hint === value);
    const reason = recovery.kind === "reconnect-required" ? publicHint(recovery.detail) ?? recoveryText(t,recovery) : recoveryText(t,recovery);`,
  )
  adapter = replaceOnce(
    adapter,
    't(actionError.action === "reconnect" ? "recoveryReconnectFailed" : "recoveryActionFailed")',
    '(actionError.action === "reconnect" ? publicHint(actionError.detail) ?? t("recoveryReconnectFailed") : t("recoveryActionFailed"))',
  )
  // Only the live Claude workflow toggle accepts a next-turn setting. Leave
  // the snapshot and the admission checks for every other control untouched.
  adapter = replaceOnce(
    adapter,
    'const groups = agentControlMenuGroups(visibleSnapshot, t, model);',
    `const groups = agentControlMenuGroups(visibleSnapshot, t, model);
  const canSchedule = (${allowNextWorkflow.toString()})(groups, snapshot, running, optionWriteAllowed);`,
  )
  adapter = replaceOnce(
    adapter,
    'item.disabled || !visibleSnapshot.editable && !visibleSnapshot.modeWritable ||',
    'item.disabled || !visibleSnapshot.editable && !visibleSnapshot.modeWritable && !(canSchedule && item.write.kind === "config" && item.write.id === "ultracode") ||',
  )
  adapter = replaceOnce(
    adapter,
    'text: t(running ? "agentControlRunning" : "agentControlReadOnly")',
    'text: t(canSchedule ? "satWorkflowNext" : running ? "agentControlRunning" : "agentControlReadOnly")',
  )
  for (const [marker, hint] of [
    ['运行中可查看设置；停止后可修改。', '动态工作流下轮生效，重选当前值可取消。'],
    [
      'Settings are read-only while running. Stop to make changes.',
      'Ultracode changes apply next turn. Select the current value to cancel.',
    ],
  ]) {
    const entry = 'agentControlRunning: "' + marker + '"'
    adapter = replaceOnce(adapter, entry, entry + ', satWorkflowNext: ' + JSON.stringify(hint))
  }

  return adapter
}

const target = process.argv[2]
if (target && !['team', 'agent-bridge'].includes(target)) throw Error('Expected team or agent-bridge')
await mkdir('lib', { recursive: true })
for (const id of target ? [target] : ['team', 'agent-bridge']) {
  const bridge = id === 'agent-bridge'
  const pkg = require('../plugins/' + id + '/package.json')
  const adapter = bridge ? await adapterClient(pkg) : null
  const result = await build({
    entryPoints: [bridge ? 'src/client/bridge.tsx' : 'src/client/index.tsx'],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"', __BRIDGE_UI__: String(bridge) },
    external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', ...pkg.dsh.client.external],
  })
  const [script] = result.outputFiles
  const stylesheets = bridge
    ? ['bridge', 'history', 'threads', 'native-session']
    : [
        'main',
        'home',
        'workspace-squads',
        'seat-bar',
        'parallel',
        'workflow',
        'desk',
        'desk-nav',
        'projects',
        'bot-avatar',
        'desk-detail',
        'task-recovery',
        'bot-chat',
        'bot-tasks',
        'bot-workspace',
      ]
  const styles = (
    await Promise.all(
      ['controls', ...stylesheets].map((name) => readFile('src/client/' + name + '.css', 'utf8')),
    )
  ).join('\n')
  // Both clients may be loaded in either order, even at different versions.
  // Give their shared control roots, portal nodes and animations distinct names.
  const css = bridge
    ? styles
        .replace(
          /\.sat(?:-(?:home-head|home-search|home-actions|home|frame|agent-choice|choice-hint|sidebar-tip))?(?![\w-])/g,
          (selector) => selector.replace('.sat', '.sab'),
        )
        .replace(/\bsat-(show|spin|tip-in)\b/g, 'sab-$1')
    : styles
  await writeFile(
    bridge ? 'lib/bridge-client.js' : 'lib/client.js',
    `(() => {
${adapter ? 'const acp = ' + adapter + ';' : ''}
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    ${adapter ? 'const bundledAcp = () => acp.factory(require);' : ''}
    const module = { exports: {} };
${script.text}
    return module.exports;
  },
  meta: () => ({ stylesheets: { ${adapter ? '...acp.meta().stylesheets,' : ''} "src/client/${id}.css": { text: () => ${JSON.stringify(css)} } } }),
});
})();\n`,
  )
  console.log('Built client', pkg.name, pkg.version)
}
