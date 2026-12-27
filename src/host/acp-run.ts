// This process runs with the profile's actual environment, including changes
// made since the last scan. Resolve again and fail closed before importing ACP.
import { fileURLToPath } from 'node:url'
import { bridges, findCli } from './local-agents.ts'

const command = process.argv[2] ?? ''
const bridge = bridges.get(command)
if (!bridge) throw new Error('Unknown ACP bridge')
const explicit = process.env.DSH_BRIDGE_EXPLICIT_PATH === '1'
delete process.env.DSH_BRIDGE_EXPLICIT_PATH
const cli = await findCli(bridge, explicit ? process.env : {})
if (!cli) throw new Error('Local CLI not found: ' + bridge.cli)
process.env[bridge.variable] = cli
const entry =
  command === 'pi-acp'
    ? import.meta.resolve('pi-acp')
    : new URL('../bridges/' + command + '.js', import.meta.url).href
process.argv.splice(1, 2, fileURLToPath(entry))
await import(entry)
