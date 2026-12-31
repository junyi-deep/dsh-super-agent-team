import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { readManifest, teamArgs } from './team.mjs'

teamArgs()
const pkg = readManifest()
const {
  outputFiles: [script],
} = await build({
  entryPoints: ['src/client/index.tsx'],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', ...pkg.dsh.client.external],
})
const stylesheets = [
  'controls',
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
const css = (
  await Promise.all(stylesheets.map((name) => readFile('src/client/' + name + '.css', 'utf8')))
).join('\n')
await mkdir('lib', { recursive: true })
await writeFile(
  'lib/client.js',
  `(() => {
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    const module = { exports: {} };
${script.text}
    return module.exports;
  },
  meta: () => ({ stylesheets: { "src/client/team.css": { text: () => ${JSON.stringify(css)} } } }),
});
})();\n`,
)
console.log('Built client', pkg.name, pkg.version)
