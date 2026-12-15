import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'

// Reuse the published DSH module (including CSS and permission UI). Only
// the editable settings id and the plugin card key change. RPC ids stay intact.
const require = createRequire(import.meta.url)
const upstream = require('@zaimokuza/dsh-acp-adapter/package.json')
const pkg = require('../package.json')
assert.equal(upstream.version, pkg.devDependencies[upstream.name])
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
const adapter = replaceOnce(bound, 'key: "@zaimokuza/dsh-acp-adapter"', 'key: "dsh-super-agent-team"')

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
    ['main', 'home', 'parallel', 'history', 'workflow', 'threads'].map((name) =>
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
