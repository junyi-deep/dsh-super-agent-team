import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TeamRemote } from '../src/shared/remote.ts'
import type { Overview } from '../src/shared/overview.ts'

// Exercise the slot callbacks and navigation model without a WebView.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-dom')
      return { url: 'data:text/javascript,export const createPortal=()=>{}', shortCircuit: true }
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client')
      return { url: 'data:text/javascript,export const Menu={}, Tooltip={}, FishLogo={}', shortCircuit: true }
    return next(specifier, context)
  },
})
const { workspaceSquads, installWorkspaceSquads } =
  await import('../src/client/workspace-squads.tsx').finally(() => hooks.deregister())

function overview(): Overview {
  const session = (id: string, wid: string) => ({
    id,
    wid,
    title: id,
    provider: 'dsh',
    model: 'default',
    running: false,
    pending: 0,
    archived: false,
    child: false,
  })
  const team = (id: string, wid: string, leader: string, ...members: string[]) => ({
    id,
    name: id,
    wid,
    leader,
    members: [leader, ...members],
    at: 1,
    paused: false,
    running: 0,
    done: 0,
    total: 0,
    attention: 0,
    reason: '',
  })
  return {
    sessions: [
      { ...session('solo', 'front'), blank: true },
      session('lead', 'front'),
      session('worker', 'front'),
      session('api', 'back'),
      session('docs', 'docs'),
    ],
    workspaces: ['front', 'back', 'docs'].map((id) => ({ id, title: id, path: '/' + id })),
    teams: [
      team('design', 'front', 'lead'),
      team('review', 'front', 'lead'),
      {
        ...team('integration', 'back', 'api', 'worker'),
        reason: '待补员',
        attention: 1,
        vacancies: [{ role: '开发', engine: 'codex', tasks: ['fix'] }],
      },
      team('isolated', 'back', 'api'),
    ],
  }
}

test('a blank, unrelated session sees all local squads and only shared cross-workspace squads', () => {
  const board = overview()
  const view = workspaceSquads(board, 'solo')
  assert.equal(view?.title, 'front')
  assert.deepEqual(
    view?.rows.map(({ team, leader }) => [team.id, leader?.id]),
    [
      ['integration', 'api'],
      ['design', 'lead'],
      ['review', 'lead'],
    ],
  )
  const shared = view?.rows[0]
  assert.match(shared!.detail, /来自 back/)
  assert.equal(shared?.status, '待补员')
  assert.deepEqual(shared?.team.vacancies, board.teams[2]?.vacancies)
  assert.equal(workspaceSquads(board, 'docs')?.rows.length, 0)
  assert.equal(workspaceSquads(board, 'missing'), undefined)
})

test('the leader follows renames and is never substituted after moving or disappearing', () => {
  const board = overview()
  const session = board.sessions.find((r) => r.id === 'lead')!
  session.title = '新主控名'
  const row = () => workspaceSquads(board, 'worker')?.rows.find((r) => r.team.id === 'review')
  assert.equal(row()?.title, '新主控名')
  assert.match(row()!.detail, /review/)
  session.wid = 'back'
  assert.equal(row()?.leader, undefined)
  board.sessions = board.sessions.filter((r) => r.id !== 'lead')
  assert.equal(row()?.leader, undefined)
  assert.equal(row()?.status, '主控不可用')
})

test('the two native slots are mutually exclusive, stay readable when busy, and start only on demand', () => {
  type Entry = (props: unknown) => { props: { sid: string; start?: () => void } } | null
  const entries = new Map<string, Entry>()
  const ctx = {
    slots: {
      inject: (_name: string, mount: () => void) => mount(),
      register: ({ name }: { name: string }, component: Entry) => entries.set(name, component),
    },
  } as unknown as Context
  const opened: string[][] = []
  installWorkspaceSquads(
    ctx,
    {} as TeamRemote,
    (sid, team) => opened.push([sid, team ?? 'chat']),
    (sid) => opened.push([sid, 'launch']),
  )
  const hero = entries.get('conversation.hero.options')!
  const header = entries.get('conversation.session.header.utilities')!
  const render = (patch: Partial<SessionSnapshot>, allowed = true) => ({
    sessionId: 'solo',
    useSession: (select: (s: Partial<SessionSnapshot>) => unknown) =>
      select({ blank: false, pendingSubmissions: [], ...patch }),
    useAccess: (scope: string) => allowed && scope === 'session/prompt',
  })
  assert.equal(hero(render({})), null)
  assert.equal(header(render({ blank: true })), null)
  assert.equal(header(render({ removed: true })), null)
  assert.equal(header(render({ running: true }))?.props.sid, 'solo')
  assert.equal(header(render({ running: true }))?.props.start, undefined)
  assert.equal(hero(render({ blank: true }, false))?.props.sid, 'solo')
  assert.equal(hero(render({ blank: true }, false))?.props.start, undefined)
  assert.deepEqual(opened, [])
  hero(render({ blank: true }))?.props.start?.()
  header(render({}))?.props.start?.()
  assert.deepEqual(opened, [
    ['solo', 'launch'],
    ['solo', ''],
  ])
})
