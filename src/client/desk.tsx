import { BotTasks, type BotSchedules } from './bot-tasks.tsx'
import { BotMap } from './bot-map.tsx'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Overview } from '../shared/overview.ts'
import type { Card, Desk } from '../shared/desk.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { engine, names } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { BotAvatar } from './bot-avatar.tsx'
import { BotRail, readPreference, remember } from './desk-nav.tsx'
import { Choice } from './choice.tsx'
import { age, lanes, scopeDesk, type Scope } from './desk-view.ts'
import type { RenameSession } from './member.tsx'
import { DeskSheet } from './desk-sheet.tsx'

export type OpenTeam = (
  sid: string,
  team?: string,
  launch?: boolean,
  focus?: { mission?: string; task?: string; member?: string; page?: 'tasks' | 'approvals' | 'members' },
) => void
export type Sheet = {
  kind: 'bot' | 'new' | 'request' | 'projects'
  tid?: string
  mid?: string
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
}: {
  group: Card['group']
  cards: Card[]
  show: Browse
  view: View
  board: boolean
}) {
  const [limit, more] = useState(20)
  const [opened, toggle] = useState(true)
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
          onClick={() => toggle(!opened)}
        >
          <Glyph name={glyph[group]} solid />
          {title}
          <small key={cards.length}>{cards.length}</small>
          <Glyph name="down" />
        </Action>
      </h3>
      {opened && (
        <div className="sat-lane-items">
          {cards.slice(0, limit).map((c) => {
            const b = view.bots.get(c.tid)
            const state = c.reason || c.status
            const activity = c.activity === state ? '' : c.activity
            return (
              <Action
                key={JSON.stringify([c.tid, c.mid])}
                className="sat-desk-card"
                aria-label={'查看需求 · ' + c.code + ' ' + c.title + ' · ' + state}
                title={['查看需求', c.code, c.title, c.activity, state].filter(Boolean).join(' · ')}
                onClick={() => show({ kind: 'request', tid: c.tid, mid: c.mid })}
              >
                <span className="sat-desk-meta">
                  <small className="sat-desk-code">{c.code || c.source}</small>
                  <span className="sat-desk-reason" key={state} data-failed={/失败|核对/.test(state)}>
                    <Glyph name={glyph[group]} solid={group === 'done'} />
                    <span>
                      {state}
                      {group === 'done' && c.total > 0 && board ? ' ' + c.done + '/' + c.total : ''}
                    </span>
                  </span>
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
                  <small className="sat-desk-time">{age(c.at)}</small>
                </span>
              </Action>
            )
          })}
          {cards.length > limit && (
            <Action className="sat-home-more" onClick={() => more(limit + 20)}>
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

function Inbox({ view, open, show, all }: { view: View; open: OpenTeam; show: Browse; all: boolean }) {
  const issues = all ? view.issues : view.issues.filter((i) => !i.mid)
  const [limit, more] = useState(6)
  if (!issues.length) return all ? <p>没有需要处理的事项</p> : null
  return (
    <div className="sat-issues">
      {issues.slice(0, limit).map((i, index) => {
        const t = view.teams.find((row) => row.id === i.tid)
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
type MainProps = DeskProps &
  BotViews & {
    query: string
    search: (query: string) => void
    sheet?: Sheet
    workspace: ReactNode
    notice: ReactNode
    startSession: () => void
    busy: boolean
    error: boolean
  }

export function RequestDesk(props: MainProps) {
  const { desk, board, query, search, open, sheet, setSheet } = props
  const [scope, filter] = useState(filters)
  const [mode, choose] = useState<Scope['mode']>('all')
  const [section, switchSection] = useState<'tasks' | 'chat' | 'graph'>('tasks')
  const [summary, reveal] = useState(false)
  const [sessions, switchSessions] = useState(false)
  const [refine, edit] = useState(false)
  const [kanbanView, switchView] = useState(() => readPreference('layout') !== 'list')
  const [updated, setUpdated] = useState(false)
  const manual = useRef(false)
  const [drafts] = useState(() => new Map<string, { tid: string; text: string; draft: boolean }>())
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const prior = useRef<{ el: Element | null; top: number } | undefined>(undefined)
  const tid = desk.bots.some((b) => b.tid === scope.tid) ? scope.tid : ''
  const view = scopeDesk(board, desk, { ...scope, tid, query, mode })
  const current = view.teams.find((t) => t.id === tid)
  const bot = view.bots.get(tid)
  const leader = current && view.byId.get(current.leader)
  const available = !!leader && leader.wid === current?.wid && !leader.archived && !leader.child
  const selected = current && !sessions && !sheet ? section : 'tasks'
  const embedded = selected !== 'tasks'
  const unfiltered =
    selected === 'chat' ? scopeDesk(board, desk, { ...filters, tid, query: '', mode: 'all' }) : view
  const filtered = !!(scope.source || scope.project || query.trim())
  const isBoard = kanbanView && mode === 'all'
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
    reveal(false)
    if (!id) switchSection('tasks')
    setSheet()
    filter({ ...scope, tid: id })
    switchSessions(work)
    choose('all')
    body.current?.scrollTo(0, 0)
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
  const modeLabel = { archive: '已归档', issues: '待处理事项', all: '' }[mode]
  const briefing = current
    ? [
        bot && '@' + bot.handle,
        leader && names[engine(leader.provider)],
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
                        body.current?.scrollTo(0, 0)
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
          {embedded ? null : !view.teams.length ? (
            <div className="sat-empty-teams">
              <Glyph name="robot" />
              <strong>建立第一个团队</strong>
              <p>选择一个工作区会话作为主控，或从团队模板开始。</p>
              <Action title="从已有会话进入编排" onClick={() => navigate('', true)}>
                <Glyph name="chat" />
                选择会话
              </Action>
              <Action title="查看项目与团队模板" onClick={() => show({ kind: 'projects' })}>
                <Glyph name="成员" />
                团队模板
              </Action>
            </div>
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
                  title="查看待办、问答和审批"
                  onClick={() => select('issues')}
                >
                  <Glyph name="bell" />
                  <span>待处理</span>
                  <small key={view.issues.length}>{view.issues.length}</small>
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
              {(modeLabel ||
                (scope.project && (!quickProjects || !byProject.has(scope.project))) ||
                scope.source) && (
                <Action className="sat-desk-filter-note" title="清除当前视图筛选" onClick={clear}>
                  {[modeLabel, scope.project, scope.source].filter(Boolean).join(' · ')}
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
              <div className="sat-desk-content" key={[tid, mode, kanbanView].join(':')}>
                {(mode === 'issues' || mode === 'all') && (
                  <Inbox view={view} show={show} open={open} all={mode === 'issues'} />
                )}
                {mode !== 'issues' &&
                  (!!count ? (
                    <div className={isBoard ? 'sat-desk-board' : 'sat-desk-list'}>
                      {groups.map((group) => (
                        <Lane
                          key={group}
                          group={group}
                          cards={view.cards.filter((c) => c.group === group)}
                          view={view}
                          show={show}
                          board={isBoard}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="sat-no-cards">
                      <Glyph name={mode === 'archive' ? 'bookmark' : filtered ? 'search' : 'board'} />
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
          <DeskSheet drafts={drafts} {...props} key={JSON.stringify(sheet)} sheet={sheet} view={view} />
        )}
      </div>
    </div>
  )
}
