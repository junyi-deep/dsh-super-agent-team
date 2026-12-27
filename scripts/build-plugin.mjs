import { execFileSync } from 'node:child_process'
const id = process.argv[2]
if (!['team', 'agent-bridge'].includes(id)) throw Error('Expected team or agent-bridge')
const run = (name, ...args) =>
  execFileSync(process.execPath, ['scripts/' + name + '.mjs', ...args], { stdio: 'inherit' })
run('build-client', id)
if (id === 'agent-bridge') {
  run('build-bridges')
  run('build-adapter')
  run('check-claude-handback', 'lib/acp')
}
run('package-plugins', id)
