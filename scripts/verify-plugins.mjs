import { readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { checkBuild, runtime, teamArgs } from './team.mjs'

teamArgs()
const pkg = checkBuild()
const req = createRequire(resolve(runtime, 'package.json'))
const self = await import(pathToFileURL(req.resolve(pkg.name)))
assert.equal(typeof self.apply, 'function')
assert.equal(self.name, 'super-agent-team')
assert(self.inject.includes('sessions'))
assert(!self.inject.includes('dshAcp'))
assert(!existsSync(resolve(runtime, 'lib/acp')))
assert(!existsSync(resolve(runtime, 'lib/bridges')))
for (const entry of Object.keys(pkg.exports))
  assert(existsSync(req.resolve(pkg.name + (entry === '.' ? '' : entry.slice(1)))))
const patch = readFileSync(resolve(runtime, pkg.dsh.bundle.patch), 'utf8')
const client = readFileSync(req.resolve(pkg.name + '/client'), 'utf8')
assert(client.includes('__ModuleLoader__'))
assert.doesNotMatch(patch, /sat-acp|dsh-agent-bridge/)
assert.doesNotMatch(client, /sat-acp-legacy-presets|dsh-acp-adapter\/client/)
console.log('Team distribution, DSH entries and host imports verified.')
