import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { allowNextWorkflow } from './acp-workflows.mjs'

// Reuse the published DSH module, permission checks and RPC identities.
const require = createRequire(import.meta.url)
const upstream = require('@zaimokuza/dsh-acp-adapter/package.json')
const pkg = require('../package.json')
assert.equal(upstream.version, pkg.devDependencies[upstream.name])
for (const field of ['inject', 'external']) {
  for (const id of upstream.dsh.client[field]) assert(pkg.dsh.client[field].includes(id), id)
}
const source = await readFile(require.resolve('@zaimokuza/dsh-acp-adapter/client'), 'utf8')
const wrapper = /^window\.__ModuleLoader__\.load\((\{[\s\S]*\})\);\s*(?:\/\/# sourceMappingURL=.*)?\s*$/.exec(
  source,
)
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
let adapter = replaceOnce(bound, 'key: "@zaimokuza/dsh-acp-adapter"', 'key: "dsh-super-agent-team"')
for (const [before, after] of [
  ['发送新消息时会尝试重连原会话，上次请求不会重发。', '发送新消息或手动恢复目标时会尝试重连原会话，不会重发上次请求。'],
  ['已接回原 Agent 会话，可以直接发送新消息。', '已接回原 Agent 会话，可以发送新消息或手动恢复目标。'],
  [
    'Sending a new message will try to reconnect this conversation without resending the previous request.',
    'Sending a new message or manually resuming a goal will try to reconnect without resending the previous request.',
  ],
  [
    'Reconnected to the original Agent session. You can send a new message.',
    'Reconnected to the original Agent session. You can send a new message or manually resume a goal.',
  ],
]) {
  adapter = replaceOnce(adapter, before, after)
}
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

const result = await build({
  entryPoints: ['src/client/index.tsx'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  external: [
    'react',
    'react/jsx-runtime',
    'react-dom',
    'react-dom/client',
    '@deepseek-ai/dsh-client-ui-primitives/client',
  ],
})
const [script] = result.outputFiles
const css = (
  await Promise.all(
    ['main', 'home', 'parallel', 'history', 'workflow', 'threads', 'desk', 'desk-nav', 'projects', 'bot-avatar', 'desk-detail', 'bot-chat', 'bot-tasks', 'bot-workspace'].map((name) =>
      readFile('src/client/' + name + '.css', 'utf8'),
    ),
  )
).join('\n')
await mkdir('lib', { recursive: true })
await writeFile(
  'lib/client.js',
  `(() => {
const acp = ${adapter};
window.__ModuleLoader__.load({
  id: "dsh-super-agent-team",
  factory(require) {
    const bundledAcp = () => acp.factory(require);
    const module = { exports: {} };
${script.text}
    return module.exports;
  },
  meta: () => ({ stylesheets: { ...acp.meta().stylesheets, "src/client/main.css": { text: () => ${JSON.stringify(css)} } } }),
});
})();\n`,
)
