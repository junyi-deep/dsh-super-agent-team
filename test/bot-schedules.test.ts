import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { activeSchedules, botTimers, createBotSchedules } from '../src/client/bot-schedules.ts'
import { applyCommand, findTeam } from '../src/host/board.ts'
import { changeWorkflow, tickWorkflows } from '../src/host/workflow.ts'
import { fresh, type Snapshot } from '../src/shared/schema.ts'
import { overview, summarize } from '../src/shared/overview.ts'

const task = {
  id: 'one',
  title: '巡检',
  scheduledAt: '2030-02-01T09:00:00Z',
  status: 'active',
  target: { kind: 'session', sessionId: 'one' },
  prompt: 'private instruction',
  involvedSessionIds: ['one', 'two'],
}

test('only active DSH schedules for the destination session appear, independently of creators and history', () => {
  const native = activeSchedules([
    task,
    { ...task, id: 'two', target: { kind: 'session', sessionId: 'two' } },
    { ...task, id: 'paused', status: 'paused' },
    { ...task, id: 'inactive', status: 'inactive' },
    { ...task, id: 'ended', status: 'ended' },
    { ...task, id: 'new', target: { kind: 'new' }, sessionId: 'one' },
    { ...task, id: 'legacy', target: undefined, sessionId: 'one' },
  ])
  assert.doesNotMatch(JSON.stringify(native), /private|involvedSessionIds/)
  const items = (sid: string) => botTimers(native, undefined, 'team', sid).map((item) => item.id)
  assert.deepEqual(items('one'), ['one', 'legacy'])
  assert.deepEqual(items('two'), ['two'])
  assert.deepEqual(items('other'), [])
})

test('the task rail follows workflow scheduling, keeps team scoping and never exports step instructions', () => {
  const state: Snapshot = {
    data: fresh(),
    workspaces: [{ id: 'w', title: 'Demo', path: '/demo' }],
    providers: [],
    sessions: [
      {
        id: 'lead',
        wid: 'w',
        title: 'Leader',
        model: 'test',
        provider: 'acp-claude',
        running: false,
        archived: false,
        child: false,
        pending: 0,
      },
    ],
  }
  const s = state.data
  const team = applyCommand(s, state, { action: 'team', workspace: 'w', sid: 'lead', title: 'Demo' })
  const at = Date.now() + 60_000
  const timers = () => overview.parse(summarize(state)).timers
  const create = (interval: number) =>
    changeWorkflow(s, state, {
      action: 'create',
      revision: s.revision,
      definition: {
        team,
        name: '团队日报',
        trigger: { kind: 'timer', at, interval },
        approvalMinutes: 0,
        steps: [{ sid: 'lead', text: 'private', review: 'self' }],
      },
    }).id!
  const id = create(30)
  const read = () => botTimers([], timers(), team, 'lead')
  assert.deepEqual(botTimers([], timers(), 'other', 'lead'), [])
  assert.doesNotMatch(JSON.stringify(timers()), /private/)
  assert.equal(read()[0]?.at, at)
  changeWorkflow(s, state, { action: 'control', op: 'pause', id, revision: s.revision })
  assert.deepEqual(read(), [])
  changeWorkflow(s, state, { action: 'control', op: 'resume', id, revision: s.revision })
  findTeam(s, team).paused = true
  assert.deepEqual(read(), [])
  findTeam(s, team).paused = false
  create(0)
  assert.equal(read().length, 2)
  tickWorkflows(s, state, at)
  assert.equal(read().length, 1)
  assert.equal(read()[0]?.active, true)
  for (const step of findTeam(s, team).tasks) step.phase = 'done'
  tickWorkflows(s, state, at + 1)
  assert.equal(read()[0]?.at, at + 30 * 60_000)
  assert.equal(read()[0]?.active, false)
  changeWorkflow(s, state, { action: 'control', op: 'delete', id, revision: s.revision })
  assert.deepEqual(read(), [])
})

test('a changed schedule supersedes stale reads, reconnect clears cached tasks, and closed views stop reading', async () => {
  const requests: Array<(value: { ok: boolean; value?: (typeof task)[] }) => void> = []
  const events = new Map<string, () => void>()
  const on = (key: string, listener: () => void) => {
    events.set(key, listener)
    return () => events.delete(key)
  }
  const ctx = {
    inject(_: string[], callback: (scope: object) => void) {
      callback({
        remote: { schedule: { catalog: () => new Promise((resolve) => requests.push(resolve)) }, $on: on },
        on,
        effect: (register: () => () => void) => events.set('dispose', register()),
      })
    },
  }
  const source = createBotSchedules(ctx as unknown as Context)
  const fire = (key: string) => events.get(key)!()
  assert.equal(requests.length, 0)
  const close = source.subscribe(() => {})
  fire('schedule/changed')
  requests[1]!({ ok: true, value: [task] })
  await Promise.resolve()
  requests[0]!({ ok: true, value: [] })
  await Promise.resolve()
  assert.equal(source.getSnapshot().tasks.length, 1)
  fire('connection/reset')
  assert.equal(source.getSnapshot().tasks.length, 0)
  requests[2]!({ ok: false })
  await Promise.resolve()
  assert.equal(source.getSnapshot().failed, true)
  const retry = source.refresh()
  requests[3]!({ ok: true, value: [task] })
  await retry
  assert.equal(source.getSnapshot().failed, false)
  close()
  fire('schedule/changed')
  assert.equal(requests.length, 4)
  assert.equal(source.getSnapshot().tasks.length, 0)
  fire('dispose')
  assert(!events.has('schedule/changed'))
})
