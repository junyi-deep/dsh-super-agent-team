import { teamArgs } from './team.mjs'

teamArgs()
await import('./build-client.mjs')
await import('./package-plugins.mjs')
