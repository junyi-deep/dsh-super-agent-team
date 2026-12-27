import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { applyCommand } from '../src/host/board.ts'
import { addressBot, normalizeDesk, projectDesk, runDesk } from '../src/host/desk.ts'
import { Engine } from '../src/host/engine.ts'
import { commitChat, prepareChat } from '../src/host/chat.ts'
import { addMission, rootOf } from '../src/host/missions.ts'
import type { Host, Output } from '../src/host/runtime.ts'
import { fresh, state, type Catalog } from '../src/shared/schema.ts'

function fixture() {
  const s = fresh()
  const c: Catalog = {
    sessions: ['leader', 'dev', 'source', 'unrelated'].map((id) => ({
      id,
      wid: id === 'source' ? 'front' : 'api',
      title: id,
      provider: 'dsh',
      model: 'test',
      pending: 0,
      running: false,
      child: false,
      archived: false,
    })),
    workspaces: ['front', 'api'].map((id) => ({ id, title: id, path: '/' + id })),
    providers: [{ id: 'dsh', name: 'DSH' }],
  }
  const tid = applyCommand(s, c, {
    action: 'team',
    workspace: 'api',
    sid: 'leader',
    mode: 'plan',
    title: 'Review',
  })
  applyCommand(s, c, { action: 'member', sid: 'dev', team: tid, level: 'work' })
  normalizeDesk(s)
  return { s, c, t: s.teams[0]!, tid, source: { sid: 'source', wid: 'front' } }
}

test('idempotent owner receipts survive restart and cannot be redirected to another source or target', () => {
  const { s, c, tid, t, source } = fixture()
  const create = {
    action: 'create' as const,
    tid,
    revision: s.revision,
    key: 'request',
    source,
    text: '修复空昵称',
  }
  const first = runDesk(s, c, create)
  s.revision++
  const resumed = state.parse(s)
  assert.deepEqual(runDesk(resumed, c, create), first)
  assert.equal(resumed.jobs.length, 1)
  assert.throws(() => runDesk(resumed, c, { ...create, text: 'changed' }), /更换/)
  assert.throws(() => runDesk(resumed, c, { ...create, source: { ...source, sid: 'dev' } }), /更换/)
  const m = rootOf(t, first.id)
  const append = {
    action: 'botMessage' as const,
    sid: source.sid,
    key: 'supplement',
    tid,
    handle: t.bot!.handle,
    leader: t.leader,
    text: '补充 ' + m.code + '：空白字符串也要处理',
  }
  const reply = addressBot(s, c, append)
  assert.match(reply.note, /已排队/)
  assert.deepEqual(addressBot(s, c, append), reply)
  assert.equal(m.followup?.text, '空白字符串也要处理')
  assert.throws(() => addressBot(s, c, { ...append, sid: 'unrelated' }), /原始会话/)
  assert.throws(() => addressBot(s, c, { ...append, text: '补充 ' + m.code + '：changed' }), /更换/)
  c.sessions.find((r) => r.id === 'source')!.wid = 'api'
  assert.throws(() => runDesk(resumed, c, create), /来源会话已移动/)
  assert.throws(() => addressBot(s, c, { ...append, key: 'second' }), /原始会话/)
  assert.equal(s.jobs.length, 1)
})

test('while a planner is running additions are coalesced into a second immutable prompt and block old approvals', async () => {
  const { s, c, tid, source } = fixture()
  let disk = s
  const prompts: string[] = []
  const answers: Array<(out: Output) => void> = []
  const host = {
    catalog: async () => c,
    send: async (_sid: string, text: string) => {
      prompts.push(text)
      return { stop: () => true, finished: new Promise<Output>((resolve) => answers.push(resolve)) }
    },
  } as unknown as Host
  const e = new Engine(host, s, async (value) => {
    disk = value
  })
  const initial = await e.workflowWrite((data, cat) =>
    runDesk(data, cat, {
      action: 'create',
      tid,
      revision: data.revision,
      source,
      key: 'create',
      text: '修复昵称',
    }),
  )
  const mid = initial.id!
  await e.tick()
  await flush()
  const root = () => rootOf(disk.teams[0]!, mid)
  const add = (text: string, key: string) =>
    e.workflowWrite((data, cat) =>
      runDesk(data, cat, { action: 'append', mid, tid, revision: data.revision, source, key, text }),
    )
  await add('兼容空字符串', 'a')
  await add('兼容空字符串', 'a')
  await add('补回归测试', 'b')
  // Enabling automatic plans after these requests were made must not
  // elevate either of the two in-flight proposals.
  await e.workflowWrite((data, cat) =>
    applyCommand(data, cat, { action: 'autoApprovePlans', revision: data.revision, team: tid, flag: true }),
  )
  assert.equal(root().pending, '修复昵称')
  assert.equal(root().followup?.text, '兼容空字符串\n补回归测试')
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0]!, /空字符串/)
  const reply = (title: string) =>
    answers.shift()!({
      status: 'completed',
      text: JSON.stringify({ tasks: [{ title, sid: 'dev', text: title }] }),
      proof: '',
      tokens: 4,
    })
  reply('昵称')
  await flush()
  assert.equal(root().pending, '兼容空字符串\n补回归测试')
  assert.equal(root().followup, undefined)
  assert.equal(root().request, '修复昵称')
  assert.equal(disk.teams[0]!.tasks.length, 1)
  await e.tick()
  await flush()
  assert.equal(prompts.length, 2)
  assert.match(prompts[1]!, /空字符串.*回归测试/)
  reply('追加覆盖')
  await flush()
  assert.equal(root().pending, undefined)
  assert.equal(root().planning, undefined)
  assert.equal(root().request, '修复昵称\n补充：兼容空字符串\n补回归测试')
  assert.equal(disk.teams[0]!.tasks.length, 2)
  assert.ok(disk.teams[0]!.tasks.every((a) => a.mission === mid && !a.approved))
  assert.equal(disk.teams[0]!.autoApprovePlans, true)
  await e.close()
})

test('interrupted planner keeps the original brief and every queued addition together for manual review', () => {
  const { s, c, t, tid } = fixture()
  const m = rootOf(t, runDesk(s, c, { action: 'create', tid, revision: s.revision, text: '确认接口' }).id)
  runDesk(s, c, { action: 'append', tid, mid: m.id, revision: s.revision, text: '检查重试策略' })
  s.jobs[0]!.phase = 'unknown'
  normalizeDesk(s)
  assert.equal(m.pending, '确认接口\n检查重试策略')
  assert.equal(m.followup, undefined)
  assert.equal(m.planning, undefined)
  assert.equal(s.jobs.length, 1)
  assert.match(projectDesk({ ...c, data: s }).cards[0]!.reason, /核对/)
})

test('only observed deliveries advance the version and feedback can requeue exactly the affected chain', () => {
  const { s, c, t, tid } = fixture()
  const mid = addMission(t, '联调')
  const m = rootOf(t, mid)
  const add = (title: string, deps: string[] = []) =>
    applyCommand(s, c, { action: 'task', team: tid, sid: 'dev', mission: mid, title, deps })
  const first = add('前端')
  add('复核', [first])
  add('后端')
  let previous = structuredClone(s)
  for (const a of t.tasks) Object.assign(a, { phase: 'done', result: 'ok', attempt: 1, run: 'a-' + a.id })
  normalizeDesk(s, previous)
  const owner = s.ownerKey
  assert.ok(owner)
  assert.equal(projectDesk({ ...c, data: s }).cards[0]!.deliveryVersion, 3)
  previous = structuredClone(s)
  t.tasks[1]!.note = 'New label'
  normalizeDesk(s, previous)
  assert.equal(m.deliveryVersion, 3)
  const note = {
    action: 'comment' as const,
    key: 'feedback',
    tid,
    mid,
    task: first,
    deliveryVersion: 1,
    text: '昵称为空',
    revision: s.revision,
  }
  runDesk(s, c, note)
  runDesk(s, c, note)
  assert.equal(m.events?.filter((e) => e.kind === 'comment').length, 1)
  const control = { team: tid, mission: mid, revision: s.revision }
  assert.throws(
    () => applyCommand(s, c, { ...control, action: 'acceptMission', deliveryVersion: 2 }),
    /交付版本/,
  )
  applyCommand(s, c, { ...control, action: 'acceptMission', deliveryVersion: 3 })
  assert.equal(m.acceptedVersion, 3)
  applyCommand(s, c, { ...control, action: 'rework', deliveryVersion: 1, task: first, text: '补充空串测试' })
  assert.deepEqual(
    t.tasks.map((a) => a.phase),
    ['ready', 'blocked', 'done'],
  )
  assert.equal(t.tasks[0]!.history?.[0]?.deliveryVersion, 1)
  assert.equal(m.acceptedVersion, undefined)
  assert.equal(m.accepted, false)
  previous = structuredClone(s)
  Object.assign(t.tasks[0]!, { phase: 'done', result: 'fixed', attempt: 2, run: 'new' })
  normalizeDesk(s, previous)
  assert.equal(t.tasks[0]!.deliveryVersion, 4)
  assert.equal(state.parse(s).ownerKey, owner)
  assert.throws(() => runDesk(s, c, { ...note, key: 'old-version' }), /交付版本/)
  assert.throws(
    () => applyCommand(s, c, { ...control, action: 'rework', deliveryVersion: 1, task: first }),
    /交付版本/,
  )
})

test('a stale native chat supplement cannot overwrite a concurrent workbench submission', () => {
  const { s, c, t, tid } = fixture()
  commitChat(s, c, prepareChat(s, c, 'leader', '修复昵称'), '1. 验证 | W2 | - | 写回归测试')
  const m = t.missions![0]!
  assert.deepEqual(m.source, { sid: 'leader', wid: 'api', key: 'chat:' + m.id })
  const earlier = prepareChat(s, c, 'leader', '补充：并发输入')
  runDesk(s, c, { action: 'append', tid, mid: m.id, text: '后续补充', revision: s.revision })
  assert.throws(() => commitChat(s, c, earlier, '1. 并发测试 | W2 | - | 检查输入'), /重新核对/)
  assert.equal(m.pending, '后续补充')
  assert.equal(t.tasks.length, 1)
  assert.equal(s.jobs.length, 1)
})

test('returning a stale review cannot reject a new result or cancel a pending plan', () => {
  const { s, c, t, tid } = fixture()
  const task = applyCommand(s, c, {
    action: 'task',
    team: tid,
    sid: 'dev',
    title: '界面复核',
    review: 'human',
  })
  const a = t.tasks[0]!
  const reject = { action: 'reject' as const, team: tid, task, text: '补齐回归测试', deliveryVersion: 1 }
  assert.throws(() => applyCommand(s, c, reject), /版本或状态已变化/)
  assert.equal(a.phase, 'ready')
  Object.assign(a, { phase: 'review', result: 'new', attempt: 2, run: 'attempt-2', deliveryVersion: 2 })
  assert.throws(() => applyCommand(s, c, reject), /版本或状态已变化/)
  assert.throws(() => applyCommand(s, c, { ...reject, action: 'approve' }), /版本或状态已变化/)
  assert.equal(a.phase, 'review')
  applyCommand(s, c, { ...reject, action: 'approve', deliveryVersion: 2 })
  assert.equal(a.phase, 'done')
})

test('legacy acceptance migrates once, a different result reopens it, and retries do not carry the old version', () => {
  const { s, c, t, tid } = fixture()
  const mid = addMission(t, '旧版成果')
  const m = rootOf(t, mid)
  applyCommand(s, c, { action: 'task', team: tid, sid: 'dev', mission: mid, title: '产物' })
  const a = t.tasks[0]!
  Object.assign(a, { phase: 'done', result: 'old', attempt: 1, run: 'attempt-1' })
  m.accepted = true
  normalizeDesk(s)
  assert.equal(m.acceptedVersion, 1)
  normalizeDesk(s)
  assert.equal(m.deliveryVersion, 1)
  let before = structuredClone(s)
  a.result = 'updated'
  normalizeDesk(s, before)
  assert.equal(m.accepted, false)
  assert.equal(m.acceptedVersion, undefined)
  assert.equal(a.deliveryVersion, 2)
  before = structuredClone(s)
  a.phase = 'ready'
  normalizeDesk(s, before)
  assert.equal(a.deliveryVersion, undefined)
  assert.equal(projectDesk({ ...c, data: s }).cards[0]!.deliveryVersion, undefined)
})
