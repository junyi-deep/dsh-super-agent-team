import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const id = process.argv[2]
if (id && !['team', 'agent-bridge'].includes(id)) throw Error('Expected team or agent-bridge')
for (const name of id ? [id] : ['team', 'agent-bridge']) {
  const cwd = resolve('dist', name)
  const out =
    process.platform === 'win32'
      ? execFileSync(
          'cmd.exe',
          ['/d', '/c', 'npm.cmd', 'pack', '--ignore-scripts', '--silent', '--pack-destination', '..'],
          { cwd },
        )
      : execFileSync('npm', ['pack', '--ignore-scripts', '--silent', '--pack-destination', '..'], { cwd })
  const file = resolve('dist', out.toString().trim())
  console.log(createHash('sha256').update(readFileSync(file)).digest('hex'), file)
}
