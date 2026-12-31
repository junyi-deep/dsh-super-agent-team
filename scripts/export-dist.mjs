// Keep Team's original market identity at the root of the dist branch.
import { cp, mkdir, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { checkBuild, runtime, teamArgs } from './team.mjs'

const dest = resolve(teamArgs('<empty output directory>'))
checkBuild()
await mkdir(dest, { recursive: true })
if ((await readdir(dest)).length) throw Error('Output must be empty')
await cp(runtime, dest, { recursive: true })
