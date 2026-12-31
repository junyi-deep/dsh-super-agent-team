import assert from 'node:assert/strict'
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'
import { gitMarketIndexSource } from '@deepseek-ai/dsh-plugin-market-index/source'
import { repository, teamName } from './team.mjs'

export const url = 'https://github.com/' + repository
const origin = gitMarketIndexSource(url)

// These are the last Bridge releases made from this repository. Installed
// profiles retain their original Git identity, including the subdirectory.
const legacyPins = [
  ['0.2.0', 'c34e7e2851f94a12cac95c36ef7a40512ae3c182'],
  ['0.1.1', '9f3509ffa25b8702e2fba179daf528b64b6a2f2c'],
  ['0.1.0', 'b900089b5aad68259b358679980784c435e13e72'],
]

export function checkMarket(index) {
  const { plugins } = parseMarketIndex(index, origin)
  const legacy = plugins.find((p) => p.name === 'dsh-agent-bridge')
  assert.deepEqual(
    legacy?.versions.map((v) => [v.version, marketInstallTarget(legacy.name, v).spec]),
    legacyPins.map(([version, sha]) => [version, origin + '#' + sha + '&path:/agent-bridge']),
    'Published Bridge market pins must remain unchanged',
  )
  const team = plugins.find((p) => p.name === teamName)
  assert(team?.versions.length, 'Missing Team market history')
  for (const v of team.versions)
    assert.equal(marketInstallTarget(teamName, v).spec, origin + '#' + v.source.commit)
  return team
}
