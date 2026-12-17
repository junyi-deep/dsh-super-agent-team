import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TeamRemote } from '../src/shared/remote.ts'

// The avatar imports DSH's browser-only primitives. Exercise the actual
// trigger callbacks in Node without mounting a renderer.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === './bot-avatar.tsx'
      ? { url: 'data:text/javascript,export function BotAvatar(){}', shortCircuit: true }
      : next(specifier, context)
  },
})
const { installBots } = await import('../src/client/bot-mention.tsx').finally(() => hooks.deregister())

function setup(sid = 'origin') {
  const sources = new Map<string, InputTriggerSource>()
  const session = { sessionId: sid as SessionId }
  const bot = { id: 'team-A', leader: 'leader-A', handle: 'review', name: 'Reviewer' }
  const sent: { leader: string; tid: string }[] = []
  const ctx: Context = {
    inject: (_deps: string[], fn: (scope: Context) => void) => fn(ctx),
    effect: (fn: () => void) => fn(),
    sessions: { binding: () => ({ session }), sessionOf: () => session, subagentAddress: () => undefined },
    inputTriggers: { registerSource: (src: InputTriggerSource) => sources.set(src.name, src) },
  } as unknown as Context
  installBots(ctx, {
    bots: async () => ({ ok: true, value: [bot] }),
    desk: async (request: (typeof sent)[number]) => {
      sent.push(request)
      return { ok: true, value: { ok: true } }
    },
  } as unknown as TeamRemote)
  const menu = sources.get('sat-bot')!
  const slash = sources.get('sat-bot-command')!
  const signal = new AbortController().signal
  async function pick(position: 'leading' | 'inline') {
    const [candidate] = await menu.candidates(session, { query: 'review', position, signal, drilled: false })
    assert.ok(candidate)
    return menu.onPick({
      position,
      session,
      candidate,
      via: 'menu',
      action: 'pick',
      span: { start: 0, end: 7, draftRev: 1 },
    })
  }
  return {
    pick,
    ctx,
    sent,
    bot,
    restore: (token: string) => slash.matchClaim!(session, token, signal),
    enter: (token: string) => slash.matchEnter!(session, token + ' text', signal, { attachments: 0 }),
  }
}

test('a restored @ chip binds the same route across reloads and title changes', async () => {
  const choice = await setup().pick('leading')
  assert.ok(typeof choice === 'object' && 'claim' in choice)
  const token = choice.claim.token.trimEnd()
  assert.match(token, /^\/@review#[\w-]{12}$/)
  const fresh = setup()
  fresh.bot.name = 'Renamed'
  const cmd = await fresh.restore(token)
  assert.ok(cmd)
  assert.equal((await cmd.submit('text', fresh.ctx, [])).kind, 'success')
  assert.deepEqual(
    fresh.sent.map(({ leader, tid }) => [leader, tid]),
    [['leader-A', 'team-A']],
  )

  for (const change of [{ id: 'team-B' }, { leader: 'leader-B' }, { sid: 'another-origin' }]) {
    const other = setup(change.sid)
    Object.assign(other.bot, change)
    await assert.rejects(other.restore(token), /重新选择/)
    // DSH can re-adjudicate literal text if the editor changed during restore.
    await assert.rejects(other.enter(token), /重新选择/)
    assert.equal(other.sent.length, 0)
  }
  await assert.rejects(fresh.enter(token.slice(0, -1)), /重新选择/)
})

test('legacy drafts require a fresh selection, deliberate plain commands and inline references still work', async () => {
  for (const token of ['/@review', '/bot:review']) {
    const old = setup()
    const stale = await old.restore(token)
    assert.ok(stale)
    assert.equal((await stale.submit('text', old.ctx, [])).kind, 'error')
    const fallback = await old.enter(token)
    assert.ok(typeof fallback === 'object' && 'claim' in fallback)
    assert.equal((await fallback.claim.submit('text', old.ctx, [])).kind, 'error')
    assert.equal(old.sent.length, 0)
    const selected = await old.pick('leading')
    assert.ok(typeof selected === 'object' && 'claim' in selected)
    assert.equal((await selected.claim.submit('text', old.ctx, [])).kind, 'success')
    const fresh = setup()
    const typed = await fresh.enter(token)
    assert.ok(typeof typed === 'object' && 'claim' in typed)
    assert.equal((await typed.claim.submit('text', fresh.ctx, [])).kind, 'success')
    assert.equal(fresh.sent.length, 1)
  }
  const inline = setup()
  const ref = await inline.pick('inline')
  assert.ok(typeof ref === 'object' && 'insert' in ref)
  assert.equal(ref.insert.label, '@review')
  assert.equal(inline.sent.length, 0)
  assert.equal(await inline.enter('/help'), undefined)
})
