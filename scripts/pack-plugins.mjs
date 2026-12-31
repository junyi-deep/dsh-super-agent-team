import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { checkBuild, runtime, teamArgs } from './team.mjs'

teamArgs()
checkBuild()
const args = ['pack', '--ignore-scripts', '--silent', '--pack-destination', '..']
const options = { cwd: runtime, encoding: 'utf8' }
const out =
  process.platform === 'win32'
    ? execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], options)
    : execFileSync('npm', args, options)
const file = resolve('dist', out.trim())
console.log(createHash('sha256').update(readFileSync(file)).digest('hex'), file)
