import type { Context } from '@deepseek-ai/cordis'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { botTitle } from '../shared/desk.ts'
import { filterOverview, type Overview } from '../shared/overview.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { Action } from './action.tsx'
import { BotAvatar } from './bot-avatar.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { SeatBar, onSeatsChanged } from './seat-bar.tsx'

type Open = (sid: string, team?: string) => void
type Props = {
  sid: string
  remote: TeamRemote
  open: Open
  start?: () => void
}

// Read visibility is independent of model selection and of "交给团队".
// The header's title-adjacent actions can be clipped on a narrow window.
export function installWorkspaceSquads(
  scope: Context,
  remote: TeamRemote,
  open: Open,
  launch: (sid: string) => void,
) {
  for (const name of ['conversation.session.header.utilities', 'conversation.hero.options'] as const) {
    const hero = name === 'conversation.hero.options'
    scope.slots.inject(name, () =>
      scope.slots.register(
        { name, id: 'sat-workspace-squads', order: hero ? -89 : 25 },
        function Squads({ sessionId, useSession, useAccess }: PropsRuntime<typeof name>) {
          const visible = useSession((s: SessionSnapshot) => !s.removed && !s.subagent && s.blank === hero)
          const idle = useSession(
            (s: SessionSnapshot) => !s.running && !s.awaitingFirstTurn && !s.pendingSubmissions.length,
          )
          const canPrompt = useAccess('session/prompt')
          if (!visible) return null
          const start = () => (hero ? launch(sessionId) : open(sessionId, ''))
          return (
            <WorkspaceSquads
              key={sessionId}
              sid={sessionId}
              remote={remote}
              open={open}
              start={idle && canPrompt ? start : undefined}
            />
          )
        },
      ),
    )
  }
}

// Only use the navigation projection. Opening this list must not fetch
// transcripts or task results, switch sessions or pick a different workspace.
export function workspaceSquads(board: Overview, sid: string) {
  const { teams, byId, space } = filterOverview(board, '')
  const self = byId.get(sid)
  if (!self?.wid || self.child || self.archived) return
  const bots = new Map(board.desk?.bots.map((b) => [b.tid, b]))
  const rows = teams
    .filter((t) => t.wid === self.wid || t.members.some((id) => byId.get(id)?.wid === self.wid))
    .map((team) => {
      const owner = byId.get(team.leader)
      const leader = owner?.wid === team.wid && !owner.archived && !owner.child ? owner : undefined
      const title = botTitle(team, leader)
      const bot = bots.get(team.id)
      const status = !leader
        ? '主控不可用'
        : team.reason ||
          (team.paused
            ? '已暂停'
            : team.running
              ? '执行中'
              : team.total
                ? team.done === team.total
                  ? '已交付'
                  : '未完成'
                : '待命')
      const detail = [
        team.wid !== self.wid && '来自 ' + space(team.wid),
        team.leader === sid ? '本会话主控' : team.members.includes(sid) && '本会话参与',
        title !== team.name && team.name,
        team.members.length + ' 人',
        team.total > 0 && team.done + '/' + team.total + ' 步',
      ]
        .filter(Boolean)
        .join(' · ')
      return {
        team,
        leader,
        title,
        avatar: bot?.avatar,
        status,
        detail,
        keywords: [title, detail, bot?.handle, status].join(' ').toLowerCase(),
      }
    })
  return { title: space(self.wid), rows }
}

function WorkspaceSquads(props: Props) {
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLSpanElement>(null)
  const id = useId()
  const inside = useRef(new WeakSet<Event>())
  useEffect(() => {
    if (!expanded) return
    // Pointer events from the SeatBar's DSH menu portal bubble through the
    // React owner even though that menu isn't a DOM descendant of the card.
    const away = (event: Event) => {
      if (!inside.current.has(event)) setExpanded(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
    }
  }, [expanded])
  function close(restore = true) {
    setExpanded(false)
    if (restore) trigger.current?.querySelector('button')?.focus()
  }
  return (
    <span
      ref={trigger}
      className="sat-squads-trigger"
      onPointerDownCapture={(e) => inside.current.add(e.nativeEvent)}
      onFocusCapture={(e) => inside.current.add(e.nativeEvent)}
    >
      <IconAction
        name="成员"
        label="查看当前工作区小队"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-haspopup="dialog"
        onClick={() => setExpanded(!expanded)}
      />
      {expanded &&
        createPortal(<SquadList {...props} id={id} anchor={trigger} close={close} />, document.body)}
    </span>
  )
}

function SquadList({
  sid,
  remote,
  open,
  start,
  id,
  anchor,
  close,
}: Props & {
  id: string
  anchor: React.RefObject<HTMLSpanElement | null>
  close: (restore?: boolean) => void
}) {
  const popup = useRef<HTMLElement>(null)
  const [state, setState] = useState<{
    board: Overview
    data: ReturnType<typeof workspaceSquads>
  }>()
  const [error, setError] = useState(false)
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [query, search] = useState('')
  useLayoutEffect(() => {
    const panel = popup.current
    const button = anchor.current
    if (!panel || !button) return
    const place = () => {
      const box = button.getBoundingClientRect()
      const above = box.top - 16
      const below = window.innerHeight - box.bottom - 16
      const up = below < 320 && above > below
      panel.style.left =
        Math.max(10, Math.min(box.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - 10)) +
        'px'
      panel.style.top = up ? 'auto' : box.bottom + 6 + 'px'
      panel.style.bottom = up ? window.innerHeight - box.top + 6 + 'px' : 'auto'
      panel.style.maxHeight = Math.min(442, up ? above : below) + 'px'
    }
    place()
    panel.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => onSeatsChanged(() => refresh((n) => n + 1)), [])
  useEffect(() => {
    const ctrl = new AbortController()
    setError(false)
    setLoading(true)
    void remote
      .overview({}, ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return
        if (!r.ok) throw r.error
        setState({ board: r.value, data: workspaceSquads(r.value, sid) })
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [remote, sid, revision])
  const data = state?.data
  const searchable = !!data && data.rows.length >= 6
  const rows = searchable
    ? data.rows.filter((r) => r.keywords.includes(query.trim().toLowerCase()))
    : data?.rows
  return (
    <section
      ref={popup}
      role="dialog"
      tabIndex={-1}
      aria-label="当前工作区小队"
      className="sat sat-squads"
      id={id}
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !e.nativeEvent.isComposing &&
          !e.defaultPrevented &&
          e.currentTarget.contains(e.target as Node)
        ) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <header>
        <strong>当前工作区小队</strong>
        <span>{data?.title}</span>
        {!!data && !error && (
          <IconAction
            name={loading ? 'running' : 'refresh'}
            label={loading ? '正在刷新工作区小队' : '刷新工作区小队'}
            aria-busy={loading}
            aria-disabled={loading}
            onClick={() => !loading && refresh((n) => n + 1)}
          />
        )}
        <IconAction name="close" label="关闭工作区小队列表" onClick={() => close()} />
      </header>
      {error || (state && !data) ? (
        <div className="sat-squads-empty" role="alert">
          {error ? '未能读取小队' : '当前会话尚未关联可用工作区'}
          <Action type="button" title="重新读取工作区小队" onClick={() => refresh((n) => n + 1)}>
            <Glyph name="refresh" />
            重试
          </Action>
        </div>
      ) : !state || !rows ? (
        <div className="sat-squads-empty" role="status">
          正在读取小队…
        </div>
      ) : (
        <>
          {searchable && (
            <input
              type="search"
              aria-label="搜索工作区小队"
              placeholder="搜索小队或主控"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          )}
          <div className="sat-squads-list">
            {rows.map(({ team, leader, title, avatar, detail, status }) => (
              <div key={team.id} className="sat-squads-item">
                <Action
                  type="button"
                  className="sat-squad-open"
                  title={
                    !leader
                      ? '主控会话不可用'
                      : (leader.blank ? '打开主控会话，首次发言后可查看编排' : '查看主控编排') +
                        ' · ' +
                        title +
                        ' · ' +
                        detail
                  }
                  aria-disabled={!leader}
                  onClick={() => {
                    if (!leader) return
                    close(false)
                    open(leader.id, leader.blank ? undefined : team.id)
                  }}
                >
                  <BotAvatar id={team.id} avatar={avatar} size={27} />
                  <span>
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </span>
                  {(!team.vacancies?.length || status !== '待补员') && (
                    <small data-attention={!!team.attention}>{status}</small>
                  )}
                </Action>
                {!!team.vacancies?.length && (
                  <SeatBar
                    team={team}
                    sessions={state.board.sessions}
                    workspaces={state.board.workspaces}
                    remote={remote}
                  />
                )}
              </div>
            ))}
            {!rows.length && (
              <div className="sat-squads-empty">
                {searchable ? '没有匹配的小队' : '当前工作区还没有小队'}
                {!searchable &&
                  (start ? (
                    <Action
                      type="button"
                      title="用当前会话发起编队，发送前可选择编队方式"
                      onClick={() => {
                        close(false)
                        start()
                      }}
                    >
                      <Glyph name="plus" />
                      发起编队
                    </Action>
                  ) : (
                    <small>可在允许发送消息的空闲会话中发起编队。</small>
                  ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
