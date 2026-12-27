import { SeatBar } from './seat-bar.tsx'
import { BotTasks, type BotSchedules } from './bot-tasks.tsx'
import { BotMap } from './bot-map.tsx'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Overview } from '../shared/overview.ts'
import type { Card, Desk } from '../shared/desk.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { engine, names } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { BotAvatar } from './bot-avatar.tsx'
import { BotRail, readPreference, remember } from './desk-nav.tsx'
import { Choice } from './choice.tsx'
import { age, cardBadge, firstTeam, lanes, scopeDesk, resultKey, type Scope } from './desk-view.ts'
import { deskStorage, type DeskStorage } from './desk-storage.ts'
import { useDeskScroll } from './desk-scroll.ts'
import { Elapsed } from './desk-time.tsx'
import { sessionSuffixes } from './team-flow.ts'
import type { RenameSession } from './member.tsx'
import { DeskSheet } from './desk-sheet.tsx'

export type OpenTeam = (
  sid: string,
  team?: string,
  launch?: boolean,
  focus?: import('./panel.tsx').DeskFocus,
) => void
export type Sheet = {
  kind: 'bot' | 'new' | 'request' | 'projects'
  tid?: string
  mid?: string
  source?: { sid: string; wid: string }
  templates?: boolean
}
export type DeskProps = {
  desk: Desk
  board: Overview
  remote: TeamRemote
  active: boolean
  rename: RenameSession
  open: OpenTeam
  refresh: () => void
  setSheet: (sheet?: Sheet) => void
  storage: DeskStorage
  openFrom?: { sid: string; wid: string }
  onRead: (tid: string, mid: string, version: number) => void
}
type View = ReturnType<typeof scopeDesk>
type TeamRow = Overview['teams'][number]
type Browse = (page: Sheet) => void
const filters = { tid: '', project: '', source: '' }
const list: Card['group'][] = ['attention', 'running', 'todo', 'done']
const kanban: Card['group'][] = ['todo', 'running', 'attention', 'done']
const glyph = {
  attention: 'bell',
  running: 'running',
  todo: 'blocked',
  done: 'check',
  archived: 'bookmark',
} as const

export function target(view: View, t: TeamRow) {
  return [t.leader, ...t.members].find((id) => view.byId.get(id)?.wid === t.wid)
}

function Lane({
  group,
  cards,
  show,
  view,
  board,
  active,
  storage,
  scope,
}: {
  group: Card['group']
  cards: Card[]
  show: Browse
  view: View
  board: boolean
  active: boolean
  storage: DeskStorage
  scope: string
}) {
  const items = useRef<HTMLDivElement>(null)
  const key = ['lane', scope, group]
  const [limit, more] = useState(() => {
    const saved = storage.get<number>([...key, 'limit'])
    return saved && Number.isSafeInteger(saved) && saved > 20 ? saved : 20
  })
  const [opened, toggle] = useState(() => storage.get([...key, 'open']) !== false)
  useDeskScroll(items, storage, JSON.stringify(key), active && opened && board && !!cards.length)
  const title = lanes[group]
  if (!cards.length) {
    if (!board) return null
    return (
      <section className="sat-lane" data-group={group} data-empty>
        <h3>
          <span className="sat-lane-header">
            <Glyph name={glyph[group]} solid />
            {title}
            <small>0</small>
          </span>
        </h3>
        <p className="sat-lane-empty">
          {
            {
              todo: '暂无待办',
              running: '暂无进行中的需求',
              attention: '暂时无需处理',
              done: '暂无已完成的需求',
              archived: '暂无已归档的需求',
            }[group]
          }
        </p>
      </section>
    )
  }
  return (
    <section className="sat-lane" data-group={group}>
      <h3>
        <Action
          className="sat-lane-header"
          aria-expanded={opened}
          title={(opened ? '收起' : '展开') + title}
          onClick={() => {
            storage.set([...key, 'open'], !opened)
            toggle(!opened)
          }}
        >
          <Glyph name={glyph[group]} solid />
          {title}
          <small key={cards.length}>{cards.length}</small>
          <Glyph name="down" />
        </Action>
      </h3>
      {opened && (
        <div className="sat-lane-items" ref={items}>
          {cards.slice(0, limit).map((c) => {
            const b = view.bots.get(c.tid)
            const state = c.reason || c.status
            const badge = cardBadge(c, board)
            const activity = c.activity === state ? '' : c.activity
            const unread = view.isUnread(c)
            const label = ['查看需求', c.code, c.title, unread && '有新成果', activity, state]
              .filter(Boolean)
              .join(' · ')
            return (
              <Action
                key={resultKey(c)}
                className="sat-desk-card"
                aria-label={label}
                data-unread={unread}
                title={label}
                onClick={() => show({ kind: 'request', tid: c.tid, mid: c.mid })}
              >
                <span className="sat-desk-meta">
                  <small className="sat-desk-code">{c.code || c.source}</small>
                  {badge && (
                    <span className="sat-desk-reason" key={state} data-failed={/失败|核对/.test(state)}>
                      <Glyph name={glyph[group]} solid={group === 'done'} />
                      <span>{badge}</span>
                    </span>
                  )}
                </span>
                <span className="sat-desk-title">{c.title}</span>
                {!!activity && activity !== c.title && (
                  <small className="sat-desk-activity">{activity}</small>
                )}
                {c.total > 0 && (!board || group !== 'done') && (
                  <span className="sat-desk-prog">
                    <span className="sat-desk-track">
                      <i style={{ width: Math.min(100, (c.done / c.total) * 100) + '%' }} />
                    </span>
                    <small>
                      {c.done}/{c.total}
                    </small>
                  </span>
                )}
                <span className="sat-desk-bottom">
                  <BotAvatar id={c.tid} avatar={b?.avatar} size={19} />
                  <small className="sat-desk-bot">@{b?.handle}</small>
                  <small className="sat-desk-time">
                    {group === 'running' && active && c.startedAt ? (
                      <Elapsed start={c.startedAt} />
                    ) : (
                      age(c.at)
                    )}
                  </small>
                </span>
              </Action>
            )
          })}
          {cards.length > limit && (
            <Action
              className="sat-home-more"
              onClick={() => {
                storage.set([...key, 'limit'], limit + 20)
                more(limit + 20)
              }}
            >
              更多{title}需求
            </Action>
          )}
        </div>
      )}
    </section>
  )
}

function issueIcon(reason: string) {
  if (/失败|核对/.test(reason)) return 'failed'
  if (/答复/.test(reason)) return '消息'
  if (/补员/.test(reason)) return '成员'
  if (/批准|验收/.test(reason)) return '审批'
  return 'bell'
}

function Inbox({
  view,
  open,
  show,
  all,
  board,
  remote,
  tid,
}: {
  board: Overview
  remote: TeamRemote
  tid: string
  view: View
  open: OpenTeam
  show: Browse
  all: boolean
}) {
  const issues = view.issues.filter((i, index, rows) => {
    if (i.reason !== '待补员') return all || !i.mid
    return !tid && rows.findIndex((r) => r.tid === i.tid && r.reason === i.reason) === index
  })
  const [limit, more] = useState(6)
  if (!issues.length) return null
  return (
    <div className="sat-issues">
      {issues.slice(0, limit).map((i, index) => {
        const t = view.teams.find((row) => row.id === i.tid)
        if (t && i.reason === '待补员' && t.vacancies?.length)
          return (
            <div className="sat-seat-inbox" key={t.id}>
              <strong>{t.name}</strong>
              <SeatBar team={t} sessions={board.sessions} workspaces={board.workspaces} remote={remote} />
            </div>
          )
        const sid = t && target(view, t)
        const r = view.byId.get(i.sid)
        const card = view.cards.find((c) => c.mid === i.mid && c.tid === i.tid)
        const label = [card?.code, i.taskTitle || card?.title || r?.title || t?.name, i.reason, age(i.at)]
          .filter(Boolean)
          .join(' · ')
        const run = () => {
          if (r?.pending && (!i.mid || i.reason === '等待答复')) open(r.id)
          else if (i.task && sid) open(sid, i.tid, false, { mission: i.mid, task: i.task, page: 'tasks' })
          else if (i.mid) show({ kind: 'request', tid: i.tid, mid: i.mid })
          else if (sid) open(sid, i.tid)
          else show({ kind: 'bot', tid: i.tid })
        }
        return (
          <Action
            key={[i.tid, i.task, i.mid, i.sid, index].join(':')}
            title={'处理 · ' + label}
            onClick={run}
          >
            <BotAvatar id={i.tid} avatar={view.bots.get(i.tid)?.avatar} size={26} />
            <span className="sat-inbox-label">
              <strong>{i.taskTitle || card?.title || r?.title || t?.name}</strong>
              <small>
                {[card?.code, '@' + view.bots.get(i.tid)?.handle, i.taskTitle && r?.title, age(i.at)]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <span className="sat-inbox-reason" data-failed={issueIcon(i.reason) === 'failed'}>
              <Glyph name={issueIcon(i.reason)} />
              {i.reason}
            </span>
            <Glyph name="arrow" />
          </Action>
        )
      })}
      {issues.length > limit && (
        <Action className="sat-home-more" onClick={() => more(limit + 10)}>
          还有 {issues.length - limit} 项
        </Action>
      )}
    </div>
  )
}

export type BotViews = {
  chat: (sid: string) => ReactNode
  schedules: BotSchedules
}
type MainProps = Omit<DeskProps, 'setSheet' | 'storage' | 'openFrom' | 'onRead'> &
  BotViews & {
    from?: { sid: string }
    consumed: () => void
    workspace: ReactNode
    notice: ReactNode
    startSession: () => void
    busy: boolean
    error: boolean
  }

function FirstTeam({
  board,
  desk,
  remote,
  startSession,
  refresh,
  show,
  created,
  space,
}: Pick<MainProps, 'board' | 'desk' | 'remote' | 'startSession' | 'refresh'> & {
  show: Browse
  created: (tid: string) => void
  space: View['space']
}) {
  const rows = board.sessions.filter((s) => !s.child && !s.archived && !s.unavailable && s.wid)
  const suffixes = sessionSuffixes(rows)
  const [sid, pick] = useState(() => (rows.length === 1 ? rows[0]!.id : ''))
  const [status, update] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [message, warn] = useState('')
  const guard = useRef(false)
  const command = firstTeam(board, sid, desk.revision)
  const busy = status !== 'idle'
  const create = async () => {
    if (!command || guard.current) return
    guard.current = true
    update('saving')
    warn('')
    try {
      const result = await remote.command(command)
      if (!result.ok) throw Error()
      if (result.value.ok) {
        update('saved')
        created(result.value.id || '')
        return
      }
      warn(result.value.note)
    } catch {
      warn('无法确认创建结果，请刷新后核对。')
    }
    guard.current = false
    update('idle')
    refresh()
  }
  return (
    <div className="sat-empty-teams">
      <Glyph name="robot" />
      <strong>建立第一个团队</strong>
      {rows.length ? (
        <>
          <p>选择主控会话。仅建队，暂不派发任务。</p>
          <Choice
            label="选择主控会话"
            placeholder={sid ? '此会话已不可用，请重新选择' : '选择主控会话'}
            value={sid}
            disabled={busy}
            items={rows.map((r) => ({
              id: r.id,
              label: [space(r.wid), r.title, names[r.engine ?? engine(r.provider)], suffixes.get(r.id)]
                .filter(Boolean)
                .join(' · '),
              provider: r.provider,
              engine: r.engine,
            }))}
            onChange={(id) => {
              pick(id)
              warn('')
            }}
          />
          <Action
            className="main"
            title="用所选会话建立协作团队，执行计划需确认"
            aria-busy={status === 'saving'}
            disabled={!command || busy}
            onClick={create}
          >
            <Glyph name={status === 'saving' ? 'running' : status === 'saved' ? 'check' : 'plus'} />
            {status === 'saving' ? '创建中' : status === 'saved' ? '已创建' : '创建团队'}
          </Action>
        </>
      ) : (
        <>
          <p>先新建一个可用的工作区会话作为主控。</p>
          <Action className="main" title="在 DSH 中新建会话" onClick={startSession}>
            <Glyph name="chat" />
            新建会话
          </Action>
        </>
      )}
      <Action
        title="查看团队模板，按角色绑定会话"
        disabled={busy}
        onClick={() => show({ kind: 'projects', templates: true })}
      >
        <Glyph name="成员" />
        团队模板
      </Action>
      {message && <p role="alert">{message}</p>}
    </div>
  )
}

export function RequestDesk(props: MainProps) {
  const { desk, board, open, from, consumed } = props
  const [storage] = useState(() => deskStorage(desk.ownerKey))
  const [sheet, setSheet] = useState<Sheet>()
  const [sourceError, setSourceError] = useState('')
  const [last] = useState(() => storage.get<Scope & { section: string }>(['view']))
  const [scope, filter] = useState(() => ({
    tid: typeof last?.tid === 'string' ? last.tid : '',
    source: typeof last?.source === 'string' ? last.source : '',
    project: typeof last?.project === 'string' ? last.project : '',
  }))
  const [query, search] = useState(typeof last?.query === 'string' ? last.query : '')
  const [mode, choose] = useState<Scope['mode']>(
    last && ['issues', 'archive', 'results'].includes(last.mode) ? last.mode : 'all',
  )
  const [section, switchSection] = useState<'tasks' | 'chat' | 'graph'>(
    last?.section === 'chat' || last?.section === 'graph' ? last.section : 'tasks',
  )
  const [summary, reveal] = useState(false)
  const [sessions, switchSessions] = useState(false)
  const [refine, edit] = useState(false)
  const [kanbanView, switchView] = useState(() => readPreference('layout') !== 'list')
  const [updated, setUpdated] = useState(false)
  const manual = useRef(false)
  const [readRevision, invalidate] = useState(0)
  const workspaces = useMemo(() => new Map(board.teams.map((t) => [t.id, t.wid])), [board.teams])
  const read = useMemo(() => {
    const items = new Map<string, number>()
    for (const c of desk.cards) {
      const wid = workspaces.get(c.tid)
      if (wid && c.deliveryVersion) items.set(resultKey(c), storage.readVersion(wid, c.tid, c.mid))
    }
    return items
  }, [storage, desk.cards, workspaces, readRevision])
  const onRead = useCallback(
    (tid: string, mid: string, version: number) => {
      const wid = workspaces.get(tid)
      if (wid && storage.markRead(wid, tid, mid, version)) invalidate((v) => v + 1)
    },
    [storage, workspaces],
  )
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (storage.watches(e.key)) invalidate((v) => v + 1)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [storage])
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const columns = useRef<HTMLDivElement>(null)
  const prior = useRef<{ el: Element | null; top: number } | undefined>(undefined)
  const tid = desk.bots.some((b) => b.tid === scope.tid) ? scope.tid : ''
  const view = scopeDesk(board, desk, { ...scope, tid, query, mode }, read)
  const current = view.teams.find((t) => t.id === tid)
  const bot = view.bots.get(tid)
  const leader = current && view.byId.get(current.leader)
  const available = !!leader && leader.wid === current?.wid && !leader.archived && !leader.child
  const selected = current && !sessions && !sheet ? section : 'tasks'
  const embedded = selected !== 'tasks'
  const unfiltered =
    selected === 'chat' ? scopeDesk(board, desk, { ...filters, tid, query: '', mode: 'all' }, read) : view
  const filtered = !!(scope.source || scope.project || query.trim())
  const isBoard = kanbanView && mode === 'all'
  const scopeKey = JSON.stringify([current?.wid, tid, mode, isBoard])
  const visible = props.active && !sheet && !sessions && !embedded
  useDeskScroll(body, storage, scopeKey, visible)
  useDeskScroll(columns, storage, 'columns' + scopeKey, visible && isBoard && view.cards.length > 0)
  useEffect(() => {
    storage.set(['view'], { ...scope, tid, mode, query, section })
  }, [storage, scope, tid, mode, query, section])
  useEffect(() => {
    if (!from || !props.active) return
    const source = board.sessions.find((s) => s.id === from.sid && !s.archived && !s.child && s.wid)
    setSourceError(
      !source
        ? '来源会话不可用，请返回会话重试。'
        : !desk.bots.length
          ? '请先建立团队，再从来源会话提交需求。'
          : '',
    )
    prior.current = undefined
    switchSessions(false)
    switchSection('tasks')
    setSheet(
      source && desk.bots.length ? { kind: 'new', source: { sid: source.id, wid: source.wid } } : undefined,
    )
    consumed()
  }, [from, props.active, board.sessions, desk.bots, consumed])
  const groups: Card['group'][] = mode === 'archive' ? ['archived'] : isBoard ? kanban : list
  const show: Browse = (page) => {
    if (!sheet) prior.current = { el: document.activeElement, top: body.current?.scrollTop || 0 }
    setSheet(page)
  }
  useLayoutEffect(() => {
    if (sheet) {
      body.current?.scrollTo(0, 0)
      return
    }
    if (!prior.current) return
    const { el, top } = prior.current
    body.current?.scrollTo(0, top)
    const anchor = el instanceof HTMLElement && el.isConnected && el !== document.body ? el : panel.current
    anchor?.focus({ preventScroll: true })
    prior.current = undefined
  }, [sheet])
  useEffect(() => {
    if (props.busy || !manual.current) return
    manual.current = false
    if (!props.error) setUpdated(true)
  }, [props.busy, props.error])
  useEffect(() => {
    if (!updated) return
    const timer = setTimeout(() => setUpdated(false), 1500)
    return () => clearTimeout(timer)
  }, [updated])
  function navigate(id: string, work = false) {
    prior.current = undefined
    setSourceError('')
    reveal(false)
    if (!id) switchSection('tasks')
    setSheet(undefined)
    filter({ ...scope, tid: id })
    switchSessions(work)
    choose('all')
  }
  const layout = (board: boolean) => {
    switchView(board)
    remember('layout', board ? 'board' : 'list')
    choose('all')
  }
  const choices = (key: 'source' | 'project', label: string) => {
    const options = [...new Set([...desk.cards.map((c) => c[key]), scope[key]].filter(Boolean))]
    if (!options.length || (key === 'source' && options.length === 1 && !scope.source)) return null
    return (
      <Choice
        label={'筛选' + label}
        value={scope[key]}
        items={[{ id: '', label: '全部' + label }, ...options.map((id) => ({ id, label: id }))]}
        onChange={(value) => filter({ ...scope, [key]: value })}
      />
    )
  }
  const select = (value: Scope['mode']) => choose(mode === value ? 'all' : value)
  const clear = () => {
    filter({ ...filters, tid })
    choose('all')
    search('')
  }
  const byProject = new Map<string, number>()
  let projectTotal = 0
  for (const c of desk.cards) {
    if ((tid && c.tid !== tid) || c.group === 'archived') continue
    projectTotal++
    if (c.project) byProject.set(c.project, (byProject.get(c.project) ?? 0) + 1)
  }
  const quickProjects = byProject.size > 0 && mode === 'all' && !refine
  const heading = current?.name || '全部需求'
  const count = view.cards.length
  const modeLabel = { archive: '已归档', issues: '待处理事项', results: '新成果', all: '' }[mode]
  const briefing = current
    ? [
        bot && '@' + bot.handle,
        leader && names[leader.engine ?? engine(leader.provider)],
        view.space(current.wid),
        bot?.reason || bot?.bio,
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        count + ' 条需求',
        view.cards.filter((c) => c.group === 'running').length + ' 进行中',
        view.cards.filter((c) => c.group === 'done').length + ' 已完成',
      ].join(' · ')
  return (
    <div className="sat-desk-shell">
      <BotRail
        storage={storage}
        active={props.active}
        view={view}
        current={tid}
        session={sessions}
        issues={desk.issues}
        sheet={sheet}
        select={navigate}
        show={show}
        sessions={() => navigate(tid, true)}
        create={props.startSession}
        rename={props.rename}
      />
      <div
        className={embedded ? 'sat-desk-main sat-inset' : 'sat sat-home sat-desk-main'}
        ref={body}
        data-board={!embedded && isBoard && !sessions && !sheet && count > 0}
        data-view={selected}
        data-summary={summary}
      >
        {props.notice}
        {sourceError && (
          <div className="sat-home-error" role="alert">
            {sourceError}
            <IconAction name="close" label="关闭提示" onClick={() => setSourceError('')} />
          </div>
        )}
        <div
          ref={panel}
          tabIndex={-1}
          hidden={!!sheet || sessions}
          className={embedded ? 'sat sat-home sat-desk' : 'sat-desk'}
        >
          <header className="sat-desk-head">
            {current && <BotAvatar id={tid} avatar={bot?.avatar} size={36} />}
            <div className="sat-desk-heading">
              <h2>{heading}</h2>
              <small>{briefing}</small>
            </div>
            {current && (
              <div className="sat-desk-team-actions">
                <div className="sat-mode" role="group" aria-label="主控视图">
                  {(
                    [
                      ['tasks', '任务', 'board'],
                      ['chat', '聊天', 'chat'],
                      ['graph', '成员图', 'graph'],
                    ] as const
                  ).map(([key, title, icon]) => (
                    <Action
                      key={key}
                      aria-label={title + '视图'}
                      aria-pressed={selected === key}
                      title={
                        key === 'tasks'
                          ? '查看主控任务'
                          : key === 'chat'
                            ? '在此与主控聊天'
                            : '在此查看成员关系画布'
                      }
                      onClick={() => {
                        reveal(false)
                        switchSection(key)
                      }}
                    >
                      <Glyph name={icon} />
                      <span>{title}</span>
                    </Action>
                  ))}
                </div>
                {selected === 'chat' && (
                  <IconAction
                    className="sat-icon sat-summary-toggle"
                    name="任务"
                    label={summary ? '收起任务摘要' : '展开任务摘要'}
                    aria-expanded={summary}
                    onClick={() => reveal(!summary)}
                  />
                )}
                <IconAction
                  name="jump"
                  label={
                    selected === 'graph'
                      ? leader?.blank
                        ? '打开主控会话，首次发言后可在会话中查看编排'
                        : '在主控会话中打开成员关系画布'
                      : '打开主控会话'
                  }
                  disabled={!available}
                  onClick={() =>
                    open(current.leader, selected === 'graph' && !leader?.blank ? tid : undefined)
                  }
                />
                <IconAction name="edit" label="编辑主控名片" onClick={() => show({ kind: 'bot', tid })} />
              </div>
            )}
            <div className="sat-main-actions">
              <IconAction
                name={props.busy ? 'running' : updated ? 'check' : 'refresh'}
                label={props.busy ? '正在刷新' : updated ? '已更新，再次刷新' : '刷新团队与会话'}
                data-updated={updated}
                aria-busy={props.busy}
                disabled={props.busy}
                onClick={() => {
                  manual.current = true
                  setUpdated(false)
                  props.refresh()
                }}
              />
              {!!view.teams.length && (
                <Action
                  className="main"
                  aria-label="新需求"
                  title={bot ? '给 @' + bot.handle + ' 新建需求' : '向主控提交需求或存入待办'}
                  onClick={() => show({ kind: 'new', tid: tid || undefined })}
                >
                  <Glyph name="plus" />
                  <span>新需求</span>
                </Action>
              )}
            </div>
          </header>
          {current && !!current.vacancies?.length && selected !== 'graph' && (
            <SeatBar
              key={tid}
              team={current}
              sessions={board.sessions}
              workspaces={board.workspaces}
              remote={props.remote}
            />
          )}
          {embedded ? null : !view.teams.length ? (
            <FirstTeam
              {...props}
              space={view.space}
              show={show}
              created={(id) => {
                clear()
                navigate(id)
                filter({ ...filters, tid: id })
                props.refresh()
              }}
            />
          ) : (
            <>
              {quickProjects && (
                <div className="sat-project-picks" role="group" aria-label="按项目筛选">
                  {[['', projectTotal] as const, ...byProject].map(([name, n]) => (
                    <Action
                      key={name}
                      aria-pressed={name === scope.project}
                      title={name ? '查看项目 · ' + name : '查看全部项目'}
                      onClick={() => filter({ ...scope, project: name === scope.project ? '' : name })}
                    >
                      {name && <Glyph name="folder" />}
                      <span>{name || '全部'}</span>
                      <small>{n}</small>
                    </Action>
                  ))}
                </div>
              )}
              <div className="sat-desk-controls">
                <div className="sat-home-search">
                  <Glyph name="search" />
                  <input
                    ref={input}
                    value={query}
                    aria-label="搜索需求"
                    placeholder="搜索需求、编号或项目"
                    onChange={(e) => search(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                        search('')
                        e.stopPropagation()
                      }
                    }}
                  />
                  {query && (
                    <IconAction
                      name="close"
                      label="清空需求搜索"
                      onClick={() => {
                        search('')
                        input.current?.focus()
                      }}
                    />
                  )}
                </div>
                <Action
                  className="sat-inbox-switch"
                  aria-label={'待处理 ' + view.issues.length}
                  aria-pressed={mode === 'issues'}
                  data-count={view.issues.length}
                  title={mode === 'issues' ? '返回全部需求' : '查看待决定事项、问答和审批'}
                  onClick={() => select('issues')}
                >
                  <Glyph name="bell" />
                  <span>待处理</span>
                  <small key={view.issues.length}>{view.issues.length}</small>
                </Action>
                <Action
                  className="sat-inbox-switch sat-unread-switch"
                  aria-label={'新成果 ' + view.unread}
                  aria-pressed={mode === 'results'}
                  data-count={view.unread}
                  title={mode === 'results' ? '返回全部需求' : '只看有未读成果的需求'}
                  onClick={() => select('results')}
                >
                  <Glyph name="preview" />
                  <span>新成果</span>
                  <small key={view.unread}>{view.unread}</small>
                </Action>
                <IconAction
                  name="bookmark"
                  label={mode === 'archive' ? '退出归档' : '查看已归档需求 · ' + view.archived}
                  aria-pressed={mode === 'archive'}
                  onClick={() => select('archive')}
                />
                <IconAction
                  name="设置"
                  label="筛选需求"
                  aria-expanded={refine}
                  aria-pressed={!!(scope.source || scope.project)}
                  onClick={() => edit(!refine)}
                />
                <div role="group" aria-label="需求视图" className="sat-layout-switch">
                  <IconAction
                    name="board"
                    label="切换为需求看板"
                    aria-pressed={isBoard}
                    onClick={() => layout(true)}
                  />
                  <IconAction
                    name="任务"
                    label="切换为紧凑列表"
                    aria-pressed={!kanbanView && mode === 'all'}
                    onClick={() => layout(false)}
                  />
                </div>
              </div>
              {refine && (
                <div className="sat-desk-filter">
                  <Choice
                    value={tid}
                    label="筛选主控"
                    items={[
                      { id: '', label: '全部主控' },
                      ...view.teams.map((t) => ({
                        id: t.id,
                        botAvatar: view.bots.get(t.id)?.avatar ?? '',
                        label: t.name + ' · @' + view.bots.get(t.id)?.handle,
                      })),
                    ]}
                    onChange={navigate}
                  />
                  {choices('project', '项目')}
                  {choices('source', '来源')}
                  <Action
                    onClick={() => {
                      clear()
                      filter(filters)
                    }}
                  >
                    重置筛选
                  </Action>
                </div>
              )}
              {((scope.project && (!quickProjects || !byProject.has(scope.project))) || scope.source) && (
                <Action
                  className="sat-desk-filter-note"
                  title="清除项目和来源筛选"
                  onClick={() => filter({ ...filters, tid })}
                >
                  {[scope.project, scope.source].filter(Boolean).join(' · ')}
                  <Glyph name="close" />
                </Action>
              )}
              <div role="status" className="sat-desk-live">
                {updated
                  ? '已更新'
                  : heading +
                    ' ' +
                    (modeLabel || '需求') +
                    ' ' +
                    (mode === 'issues' ? view.issues.length : count) +
                    ' 项'}
              </div>
              <div className="sat-desk-content" key={scopeKey}>
                {(mode === 'issues' || mode === 'all') && (
                  <Inbox
                    tid={tid}
                    board={board}
                    remote={props.remote}
                    view={view}
                    show={show}
                    open={open}
                    all={mode === 'issues'}
                  />
                )}
                {(mode !== 'issues' || !view.issues.length) &&
                  (mode !== 'issues' && count ? (
                    <div className={isBoard ? 'sat-desk-board' : 'sat-desk-list'} ref={columns}>
                      {groups.map((group) => (
                        <Lane
                          key={group}
                          group={group}
                          storage={storage}
                          scope={scopeKey}
                          active={visible}
                          cards={view.cards.filter((c) => c.group === group)}
                          view={view}
                          show={show}
                          board={isBoard}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="sat-no-cards">
                      <Glyph
                        name={
                          filtered
                            ? 'search'
                            : mode === 'archive'
                              ? 'bookmark'
                              : mode === 'results'
                                ? 'preview'
                                : mode === 'issues'
                                  ? 'bell'
                                  : 'board'
                        }
                      />
                      <strong>
                        {filtered ? '没有匹配的需求' : modeLabel ? '暂无' + modeLabel : '还没有需求'}
                      </strong>
                      {filtered ? (
                        <Action onClick={clear}>清除筛选</Action>
                      ) : (
                        !modeLabel && (
                          <p>
                            {bot
                              ? '点击「新需求」给 @' + bot.handle + ' 安排任务。'
                              : '选择主控，或点击「新需求」开始。'}
                          </p>
                        )
                      )}
                    </div>
                  ))}
              </div>
            </>
          )}
        </div>
        {embedded &&
          props.active &&
          current &&
          (!available ? (
            <p role="status" className="sat-chat-status">
              主控会话不可用，请检查工作区与会话状态。
            </p>
          ) : selected === 'chat' ? (
            <div
              className="sat-bot-body"
              key={tid}
              onKeyDown={(e) => {
                if (summary && e.key === 'Escape' && !e.nativeEvent.isComposing) reveal(false)
              }}
            >
              {props.chat(current.leader)}
              {summary && (
                <button
                  className="sat-summary-shade"
                  aria-label="关闭任务摘要"
                  tabIndex={-1}
                  onClick={() => reveal(false)}
                />
              )}
              <div className="sat sat-home sat-mini-rail">
                <BotTasks
                  view={unfiltered}
                  tid={tid}
                  timers={board.timers}
                  show={show}
                  schedules={props.schedules}
                />
              </div>
            </div>
          ) : (
            <BotMap key={tid} remote={props.remote} sid={current.leader} tid={tid} open={open} />
          ))}
        {sessions && !sheet && props.workspace}
        {sheet && (
          <DeskSheet
            {...props}
            openFrom={sheet.source}
            onRead={onRead}
            storage={storage}
            setSheet={setSheet}
            key={JSON.stringify(sheet)}
            sheet={sheet}
            view={view}
          />
        )}
      </div>
    </div>
  )
}
