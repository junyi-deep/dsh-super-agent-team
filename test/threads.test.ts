import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { mention, threadsRequest, threadsResult, type Link } from '../src/shared/threads.ts'
import { Threads, anchor, beforeCut, packHistory, visibleLines } from '../src/host/threads.ts'
import { takeGrants, redeem } from '../src/host/thread-delegation.ts'
import type { NativeHost } from '../src/host/runtime.ts'

const route = { provider: 'acp-claude', model: 'sonnet' }
const text = (text: string) => ({ type: 'text', text })
const user = (seq: number, body: string, kind = 'user') =>
  ({
    type: 'user/message',
    seq,
    time: seq,
    data: { source: { kind }, content: [text(body)] },
  }) as unknown as SessionEvent
const answer = (seq: number, body: string) =>
  ({
    type: 'assistant/message',
    seq,
    time: seq,
    data: { message: { content: [{ type: 'thinking', text: 'private' }, text(body)] } },
  }) as unknown as SessionEvent
const message = (value: string) =>
  ({ source: { kind: 'user' }, content: [text(value)] }) as unknown as UserMessage
const signal = new AbortController().signal
function setup() {
  const links = new Map<string, Link>()
  const logs = new Map([
    ['A', [user(1, 'request'), user(2, 'secret', 'session-reference'), answer(3, 'A1'), answer(4, 'future')]],
    ['other', [user(1, 'outside')]],
    ['child', [answer(1, 'agent output')]],
  ])
  const archived: string[] = []
  const sessions = () =>
    [...logs.keys()].map((id) => ({
      id,
      wid: id === 'other' ? 'api' : 'front',
      title: 'repeated',
      ...route,
      running: false,
      blank: !logs.get(id)?.length,
      child: id === 'child',
      archived: false,
      pending: 0,
    }))
  const agent = (id: string) =>
    ({
      id,
      session: { snapshotEvents: () => logs.get(id), header: { origin: 'user' } },
      model: { current: () => route },
    }) as unknown as Agent
  const ctx = {
    get: () => true,
    sessionQuery: {
      async readSurface(id: string) {
        return { session: { id }, events: logs.get(id) }
      },
    },
    agents: { get: agent },
    workspaceRegistry: {
      archivedSessionIds: archived,
      environments: { mainDirectory: (id: string) => '/' + id },
      list: () =>
        ['front', 'api'].map((id) => ({
          id,
          defaultEnvironmentId: id,
          sessionIds: sessions()
            .filter((r) => r.wid === id)
            .map((x) => x.id),
        })),
    },
  } as unknown as Context
  const host = {
    catalog: async () => ({
      workspaces: [
        { id: 'front', title: 'Front' },
        { id: 'api', title: 'API' },
      ],
      sessions: sessions(),
    }),
    models: async () => ['sonnet'],
    async create() {
      const id = 'seg' + logs.size
      logs.set(id, [])
      return id
    },
  } as unknown as NativeHost
  const threads = new Threads(ctx, host, signal, {
    get: (id) => links.get(id),
    async put(id, l) {
      links.set(id, l)
    },
  })
  return { logs, links, agent, threads, archived }
}

test('explicit references encode the id, not the display title, even for disjoint workspaces', async () => {
  const uri = mention('a/)😄', 'title](dsh-session:unsafe)\n')
  assert.equal(uri.match(/dsh-session:/g)?.length, 1)
  assert.equal(
    JSON.parse(Buffer.from(uri.split('dsh-session:')[1]!.slice(0, -1), 'base64url').toString()),
    'a/)😄',
  )
  const { threads, archived } = setup()
  const find = threadsRequest.parse({ action: 'find', sid: 'A', query: 'API repeated' })
  const rows = threadsResult.parse(await threads.run(find)).rows!
  assert.deepEqual(
    rows.map((x) => x.id),
    ['other'],
  )
  for (const target of ['A', 'child', 'missing'])
    assert.equal((await threads.run({ action: 'reference', sid: 'A', target })).ok, false)
  const q = { action: 'reference' as const, sid: 'A', target: 'other' }
  assert.equal((await threads.run(q)).token, mention('other', 'repeated'))
  archived.push('other')
  assert.equal((await threads.run(q)).ok, false)
})
test('handoff includes only a frozen prefix, injects once and can page its exact ancestry', async () => {
  const { threads, logs, agent, archived } = setup()
  const { sid } = await threads.run({ action: 'branch', sid: 'A', ...route, through: 3 })
  assert.ok(sid)
  const msg = message('continue')
  await assert.rejects(threads.prepare(agent(sid), msg, signal, { ...route, model: 'different' }), /接续目标/)
  assert.equal(await threads.recall(sid, ''), '[]')
  const { extra } = await threads.prepare(agent(sid), msg, signal, route)
  assert.equal(extra.length, 1)
  assert.match(JSON.stringify(extra), /A1/)
  assert.doesNotMatch(JSON.stringify(extra), /secret|future|private|outside/)
  logs.get(sid)!.push(user(1, 'transfer', 'super-team-transfer'), user(2, 'own'))
  assert.equal((await threads.prepare(agent(sid), msg, signal, route)).extra.length, 0)
  assert.deepEqual(JSON.parse(await threads.recall(sid, 'A1')), [[2, 'assistant', 'A1']])
  assert.equal(await threads.recall(sid, 'A1', 2), '[]')
  const sequence = await threads.run({ action: 'preview', sid, target: sid, combined: true })
  assert.deepEqual(
    sequence.lines?.map((x) => [x.origin, x.localSeq]),
    [
      ['A', 1],
      ['A', 3],
      [sid, 2],
    ],
  )
  const fork = (await threads.run({ action: 'branch', sid, ...route })).sid!
  const hand = await threads.prepare(agent(fork), msg, signal, route)
  assert.match(JSON.stringify(hand), /own/)
  assert.match(JSON.stringify(hand), /A1/)
  logs.get('A')!.push(answer(5, 'newer'))
  assert.doesNotMatch(await threads.recall(sid, ''), /newer/)
  archived.push('A')
  assert.equal(await threads.recall(sid, ''), '[]')
})
test('a reused ordinal cannot authorize replacing the prefix and oversized turns stay bounded', () => {
  const lines = visibleLines([user(1, 'first'), answer(2, 'old')])
  const cut = { through: 2, anchor: anchor(lines) }
  lines[1]!.text = 'replaced'
  assert.deepEqual(beforeCut(lines, cut), [])
  const packed = packHistory([
    ...lines,
    ...Array.from({ length: 100 }, (_, i) => ({ ...lines[1]!, seq: i + 3, text: 'large'.repeat(4000) })),
    { ...lines[1]!, seq: 104, text: 'final' },
  ])
  assert.ok(packed.length <= 12000)
  assert.equal(JSON.parse(packed)[0][2], 'first')
  assert.equal(JSON.parse(packed).at(-1)[2], 'final')
})
const key = crypto.randomUUID(),
  marker = '[[sat-delegate:' + key + ']]'
const grants = () => new Map([[key, { sid: 'A', ...route, expires: Date.now() + 60000 }]])
test('delegation chips are scoped, expiring, and consumed atomically', () => {
  const g = grants()
  assert.throws(() => takeGrants('B', marker, g))
  assert.throws(() => takeGrants('A', marker + marker, g))
  assert.equal(g.size, 1)
  assert.equal(takeGrants('A', marker, g)[0]!.model, 'sonnet')
  assert.throws(() => takeGrants('A', marker, g))
  const old = grants()
  old.get(key)!.expires = 1
  assert.throws(() => takeGrants('A', marker, old))
})
test('cancel targets only the actual activation and a refused child never returns its output', async () => {
  const { agent } = setup()
  const controller = new AbortController()
  let stopped = 0
  const ctx = {
    subagents: {
      getProvider: () => ({ name: 'spawn', capabilities: { agentOptions: true } }),
      async startActivation() {
        return {
          childId: 'child',
          messageId: 'm',
          dispose: async () => {
            stopped++
          },
          result: Promise.resolve({ stopReason: 'completed', output: [text('private')] }),
        }
      },
    },
    sessionQuery: { readSession: async () => ({ events: [] }) },
  } as unknown as Context
  const host = {
    result: async () => ({ status: 'failed' as const, text: 'private', proof: '', tokens: 0 }),
  }
  const pending = grants()
  await assert.rejects(redeem(ctx, host, agent('A'), message(marker), pending, signal))
  assert.equal(pending.size, 1)
  const r = await redeem(ctx, host, agent('A'), message(marker + ' work'), pending, signal)
  assert.match(r!.label, /0\/1/)
  assert.doesNotMatch(r!.result, /private/)
  const active = redeem(ctx, host, agent('A'), message(marker + ' work'), grants(), controller.signal)
  controller.abort()
  await assert.rejects(active)
  assert.equal(stopped, 1)
})
