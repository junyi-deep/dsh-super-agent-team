import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanReport, collect, type Activity } from '../src/host/delegations.ts'
import { transcript } from '../src/host/projection.ts'
import { deliveryText } from '../src/host/runtime.ts'
import { SessionId, SESSION_FORMAT_VERSION, type SessionHeader } from '@deepseek-ai/dsh-session'
const sid = 'session-owner',
  binding = 'parent-thread',
  id = 'child-thread'
const row = (name: string, n: number, raw: unknown): Activity => ({
  dshSessionId: sid,
  ownerDshSessionId: sid,
  kind: 'tool',
  status: 'completed',
  activityId: name,
  revisionSeq: n,
  presentation: name,
  time: 100 + n,
  rawDetail: JSON.stringify(raw),
})
const codex = (spawn: boolean) =>
  row(spawn ? 'spawnAgent' : 'wait', spawn ? 1 : 2, {
    rawInput: {
      senderThreadId: binding,
      receiverThreadIds: [id],
      prompt: spawn ? 'Check the contract' : null,
      agentsStates: {
        [id]: { status: spawn ? 'pendingInit' : 'completed', message: spawn ? null : 'Verified' },
      },
    },
  })
const oc = (parentSessionId = binding, child = id) =>
  row('Read only research', 3, {
    rawInput: { subagent_type: 'general', description: 'Read only research', prompt: 'Check contract' },
    rawOutput: {
      metadata: { parentSessionId, sessionId: id },
      output: '<task id="' + child + '" state="completed">\n<task_result>\nVerified\n</task_result>\n</task>',
    },
  })
test('Codex joins spawn and wait by parent and thread and folds duplicate revisions', () => {
  const rows = [codex(false), codex(true), codex(true), codex(false)]
  assert.deepEqual(collect('acp-codex', sid, binding, rows), [
    {
      nativeId: id,
      label: 'Codex · Check the contract',
      task: 'Check the contract',
      result: 'Verified',
      start: 101,
      end: 102,
    },
  ])
  assert.deepEqual(collect('acp-codex', sid, 'other-parent', rows), [])
  assert.deepEqual(collect('acp-codex', sid, binding, [codex(true)]), [])
  assert.deepEqual(collect('acp-codex', sid, binding, [codex(false)]), [])
})
test('OpenCode requires matching metadata, task result and a terminal status', () => {
  assert.equal(collect('acp-opencode', sid, binding, [oc(), oc()])[0]?.result, 'Verified')
  for (const r of [
    oc('other-parent'),
    oc(binding, 'other-child'),
    { ...oc(), status: 'failed' },
    { ...oc(), status: 'cancelled' },
    { ...oc(), ownerDshSessionId: 'another' },
    { ...oc(), rawDetail: '{}' },
  ])
    assert.deepEqual(collect('acp-opencode', sid, binding, [r]), [])
  assert.deepEqual(collect('acp-pi', sid, binding, [oc()]), [])
  assert.deepEqual(collect('acp-claude', sid, binding, [oc()]), [])
})
test('one-shot publication is deterministic and never copies usage or authentication fields', () => {
  const parent: SessionHeader = {
    id: SessionId(sid),
    version: SESSION_FORMAT_VERSION,
    createdAt: 1,
    isSeeded: false,
    cwd: '/tmp',
  }
  const child = collect('acp-opencode', sid, binding, [oc()])[0]!
  const first = transcript(parent, 'acp-opencode', child)
  assert.deepEqual(transcript(parent, 'acp-opencode', child), first)
  assert.equal(first.header.parentSession, sid)
  assert.equal(first.header.origin, 'subagent')
  const descriptor = first.events[0]
  assert.ok(descriptor?.type === 'subagent/descriptor' && descriptor.data.mode === 'one-shot')
  const result = first.events.find((e) => e.type === 'assistant/message')
  assert.equal(result?.data.usage, undefined)
  assert.equal(cleanReport('Bearer abcdefghijklmnop'), 'Bearer [redacted]')
})
test('Pi startup and Claude status notices do not become cross-workspace task results', () => {
  const v = (text: string) => ({ type: 'text', text })
  assert.equal(
    deliveryText([
      v('pi v1.10.0\n---\n\n## Skills\n- /private/user/paths'),
      { type: 'reasoning', text: 'hidden' },
      v('answer'),
    ]),
    'answer',
  )
  assert.equal(
    deliveryText([v("> **Warning:** Auto mode's built-in safety check ..."), v('a'), v('b')]),
    'a\nb',
  )
  assert.equal(deliveryText([v('pi version information')]), 'pi version information')
  assert.equal(
    deliveryText([
      v('pi v1.10.0\n---\n\n## Context\n- /private/AGENTS.md\n\n## Skills\n- /private/paths\nOK'),
    ]),
    'OK',
  )
})
