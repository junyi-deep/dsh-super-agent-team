import { SeatBar, onSeatsChanged, seatsChanged } from './seat-bar.tsx'
import { vacancies } from '../shared/seats.ts'
import { TaskOutline } from './outline.tsx'
import { missionsOf } from '../shared/missions.ts'
import { MissionItem, StepRecords } from './missions.tsx'
import { MemberFields, RemoveMember, renameSession, SessionName } from './member.tsx'
import { PendingCard, PlanApproval, type DecisionHost } from './approval.tsx'
import { Action, Disclosure } from './action.tsx'
import { Post } from './post.tsx'
import { roundTasks } from './layout.ts'
import { Canvas } from './canvas.tsx'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import { providerOption } from './kernels.ts'
import { Choice } from './choice.tsx'
import type { TeamRemote } from '../shared/remote.ts'
import { useEffect, useLayoutEffect, useState, useRef, useSyncExternalStore } from 'react'
import {
  type Command,
  type Child,
  type Snapshot,
  type Task,
  type Row,
  type Team,
  engine,
  names,
  modes,
} from '../shared/schema.ts'
import { Glyph, IconAction } from './glyph.tsx'
import { needsPlan, participant, taskState } from './presentation.ts'
import { AgentIcon } from './icons.tsx'
import { Editor, LimitsForm, roleNames, modeNames, reviewNames, type Modal, type Run } from './forms.tsx'
import { activeTeam, teamDraft, type Formation } from './team-flow.ts'
import { FormationActions, TeamStart } from './team-start.tsx'
import { SessionDirectory } from './session-directory.tsx'

export type DeskFocus = {
  mission?: string
  task?: string
  member?: string
  page?: 'tasks' | 'approvals' | 'members' | 'settings'
}
export type Props = {
  initialFocus?: DeskFocus
  catalog: () => Promise<readonly ModelProviderGroup[]>
  decisionHost: DecisionHost
  start: (prefix: string) => boolean
  initialTeam?: string
  openTeam?: (sid: string, team: string) => void
  sid: string
  remote: TeamRemote
  open: (sid: string) => void
}
type Flyout =
  '任务' | '成员' | '消息' | '审批' | '设置' | '执行会话' | '任务详情' | '会话请求' | '编队选项' | ''
const buttonLabel = (button: HTMLButtonElement) =>
  button.getAttribute('aria-label') || button.textContent || ''
const picked = new Map<string, string>()
function Children({ sid, query, open }: { sid: string; query: Run; open: Props['open'] }) {
  const [rows, setRows] = useState<Child[]>()
  const [counter, reload] = useState(0)
  const [reading, setReading] = useState(true)
  useEffect(() => {
    let live = true
    setReading(true)
    void query({ action: 'children', sid }).then((result) => {
      if (live) {
        setRows(result?.children)
        setReading(false)
      }
    })
    return () => {
      live = false
    }
  }, [sid, counter])
  return (
    <>
      <div className="sat-section">
        <h3>原生子代理 {rows?.length}</h3>
        <Action
          className="sat-icon"
          title="刷新目录"
          aria-label="刷新目录"
          disabled={reading}
          onClick={() => reload(counter + 1)}
        >
          <Glyph name={reading ? 'running' : 'refresh'} />
        </Action>
      </div>
      {!rows?.length && <small>{reading ? '读取中…' : rows ? '暂无子代理记录' : '读取失败，请重试'}</small>}
      {rows?.map((r) => {
        const mode =
          r.mode === 'one-shot'
            ? '单次 · 只读'
            : r.mode === 'continuable'
              ? '可续聊'
              : r.mode === 'external'
                ? '外部'
                : '诊断'
        const label =
          r.label +
          ' · ' +
          mode +
          ' · ' +
          (r.activity === 'inactive' ? '未运行' : r.activity === 'running' ? '运行中' : r.activity)
        return (
          <Action
            className="link sat-child"
            key={r.parent + r.id}
            title={'查看原生子代理 · ' + label}
            aria-label={label}
            disabled={r.mode !== 'one-shot' && r.mode !== 'continuable'}
            onClick={() => open(r.id)}
            style={{ paddingInlineStart: 5 + Math.max(0, Math.min(6, r.depth - 1)) * 10 }}
          >
            <Glyph name={r.mode === 'one-shot' ? 'lock' : r.mode === 'continuable' ? 'chat' : 'unknown'} />
            <span>{r.label}</span>
            <Glyph name={r.activity === 'running' ? 'running' : 'idle'} />
          </Action>
        )
      })}
    </>
  )
}
function MessageList({ last, children }: { last?: string; children: React.ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [away, setAway] = useState(false)
  function bottom() {
    const el = viewport.current
    if (el) el.scrollTop = el.scrollHeight
    follow.current = true
    setAway(false)
  }
  useLayoutEffect(() => {
    const el = viewport.current!
    const observer = new ResizeObserver(() => {
      if (follow.current) bottom()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (follow.current) bottom()
  }, [last])
  return (
    <div className="sat-log">
      <div
        role="log"
        aria-label="团队消息"
        tabIndex={0}
        ref={viewport}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 20
          setAway(!follow.current)
        }}
      >
        {children}
      </div>
      {away && (
        <Action
          className="sat-icon sat-latest"
          title="跳到最新消息"
          aria-label="跳到最新消息"
          onClick={() => {
            bottom()
            viewport.current?.focus({ preventScroll: true })
          }}
        >
          <Glyph name="down" />
        </Action>
      )}
    </div>
  )
}
export function Panel({
  sid,
  remote,
  open,
  start,
  decisionHost,
  catalog,
  initialTeam,
  initialFocus,
  openTeam,
}: Props) {
  const [s, set] = useState<Snapshot>()
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const [selection, choose] = useState(initialTeam ?? picked.get(sid))
  const [search, setSearch] = useState('')
  useEffect(() => {
    if (initialTeam) choose(initialTeam)
  }, [initialTeam])

  const jump = useRef(initialFocus)
  useEffect(() => {
    if (initialFocus) jump.current = initialFocus
  }, [initialFocus])
  const [tab, page] = useState<Flyout>('')
  const [focus, expand] = useState('')
  const [left, place] = useState(false)
  const [tree, setTree] = useState(false)
  const [scope, setScope] = useState('')
  const [all, showAll] = useState(true)

  const [wide, setWide] = useState(false)
  const [options, setOptions] = useState(false)
  const trigger = useRef<HTMLElement | null>(null)
  function show(next: Flyout, side = false) {
    notify('')
    if (!tab || root.current?.querySelector('aside')?.contains(document.activeElement) === false)
      trigger.current = document.activeElement as HTMLElement
    if (next !== tab) {
      setSearch('')
      setWide(false)
      setOptions(false)
      more('')
    }
    place(side)
    page(next)
  }
  function dismiss() {
    page('')
    expand('')
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (tab && !modal) {
      const selector =
        tab === '消息' && target
          ? '.sat-compose textarea'
          : tab === '成员' && window.matchMedia('(pointer: fine)').matches
            ? '.sat-directory-search input'
            : '.sat-fly .sat-close'
      root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
    }
  }, [tab, tab === '执行会话' || tab === '任务详情' || tab === '会话请求' ? focus : ''])

  const [modal, edit] = useState<Modal>()

  const [groups, remember] = useState<readonly ModelProviderGroup[]>([])
  const wantCatalog = tab === '设置' || modal?.type === 'spawn' || modal?.type === 'handoff'
  useEffect(() => {
    if (!wantCatalog) return
    let live = true
    void catalog()
      .then((list) => {
        if (live) remember(list)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [wantCatalog, catalog])
  const { pending } = decisionHost
  const interactions = useSyncExternalStore(
    (fn) => pending.subscribe(fn),
    () => pending.getSnapshot(),
  )
  const [target, address] = useState('')
  const seq = useRef(0)
  const sending = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const expandedStep = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const step = expandedStep.current
    const fly = step?.closest('.sat-fly')
    if (!step || !fly || modal) return
    const header = fly.querySelector('.sat-fly-head')?.clientHeight ?? 0
    step.scrollIntoView({ block: step.offsetHeight > fly.clientHeight - header ? 'start' : 'nearest' })
  }, [tab, focus, modal])
  const [notice, notify] = useState('')
  const [readError, retry] = useState('')
  const [expandedMember, more] = useState('')
  const restore = useRef<{ label: string; index: number; top: number } | undefined>(undefined)
  const [draft, compose] = useState('')
  const [linked, link] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const panel = root.current
    if (!panel) return
    if (modal) {
      panel.scrollTop = 0
      const field = panel.querySelector<HTMLElement>(
        '.sat-editor :is(input:not([type=hidden]),textarea,.sat-trigger):enabled',
      )
      const heading = panel.querySelector<HTMLElement>('.sat-editor h3')
      ;(field ?? heading)?.focus({ preventScroll: true })
    } else if (restore.current) {
      const { label, index, top } = restore.current
      const trigger = Array.from(panel.querySelectorAll('button')).filter((b) => buttonLabel(b) === label)[
        index
      ]
      panel.scrollTop = top
      ;(trigger ?? panel.querySelector<HTMLElement>('header button'))?.focus({
        preventScroll: true,
      })
      restore.current = undefined
    }
  }, [modal])
  useEffect(() => {
    if (error) root.current?.querySelector<HTMLElement>('[role="alert"]')?.focus()
  }, [error])

  async function refresh() {
    const n = ++seq.current
    try {
      const v = await remote.snapshot({})
      if (n !== seq.current) return
      if (!v.ok) throw v.error
      retry('')
      set(v.value)
    } catch (e) {
      if (n === seq.current) retry('读取失败 · ' + String(e))
    }
  }
  useEffect(() => {
    void refresh()
    const unsubscribe = onSeatsChanged(() => void refresh())
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 2400)
    return () => {
      seq.current++
      unsubscribe()
      clearInterval(timer)
    }
  }, [])
  const query: Run = async (q) => {
    try {
      const result = await remote.command(JSON.parse(JSON.stringify(q)))
      if (!result.ok) throw result.error
      if (!result.value.ok) throw Error(result.value.note)
      return result.value
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e))
    }
  }
  const run: Run = async (q) => {
    if (sending.current) return
    sending.current = true
    notify('')
    lock(true)
    warn('')
    try {
      const v = await query(q)
      if (v) {
        const messages: Record<string, string> = {
          team: '团队已创建',
          task: '任务已添加',
          approve: '已批准',
          reject: q.text ? '已退回修改' : '已拒绝执行',
          rework: '已退回修改，后续步骤待复验',
          archiveMission: q.flag ? '已归档，可从任务列表恢复' : '已恢复',
          deleteMission: '已删除主任务和所属记录',
          confirmScope: '已确认范围',
          acceptMission: q.flag ? '主任务已完成，可归档或保留' : '主任务已重新打开',
          plan: '计划已批准',
          autoApprovePlans: q.flag ? '新计划将自动放行' : '新计划需手动批准',
          limits: '限制已保存',
          memberProvider: '新成员默认内核已更新',
          message: '消息已发送',
          member: '成员已更新',
          queue: q.flag ? '队列已暂停' : '队列已恢复',
          pause: q.flag ? '已暂停派发' : '已恢复派发',
          remove: '已移除团队引用',
          assign: '分工已更新',
        }
        if (v.note.includes('未投递') || v.note.includes('待确认')) warn(v.note)
        else notify(v.note === '已更新' ? (messages[q.action] ?? v.note) : v.note)
      }
      if (
        v &&
        ['member', 'spawn', 'assign', 'remove', 'reject', 'archiveMission', 'deleteMission'].includes(
          q.action,
        )
      )
        seatsChanged()
      await refresh()
      return v
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const self = s?.sessions.find((r) => r.id === sid && !r.archived && !r.child)
  const wid = self?.wid ?? ''
  const teams =
    s?.data.teams.filter((t) => wid && (t.wid === wid || t.members.some((m) => m.wid === wid))) ?? []
  const led = teams.filter((x) => x.leader === sid)
  const t = activeTeam(teams, sid, selection)
  useEffect(() => showAll(true), [t?.id, t?.chatAt])
  useEffect(() => {
    setScope('')
    setSearch('')
    setTree(false)
    address('')
    compose('')
    link('')
    more('')
    expand('')
    edit(undefined)
    page('')
  }, [t?.id])
  useEffect(() => {
    const target = jump.current
    if (!t || !target || (initialTeam && initialTeam !== t.id)) return
    jump.current = undefined
    if (target.mission) setScope(target.mission)
    if (target.member && t.members.some((m) => m.sid === target.member)) {
      expand(target.member)
      page(target.page === 'approvals' ? '会话请求' : '执行会话')
    } else if (target.task && t.tasks.some((a) => a.id === target.task)) {
      expand(target.task)
      page('任务详情')
    } else if (target.page === 'settings') page('设置')
    else page(target.page === 'members' ? '成员' : target.page === 'approvals' ? '审批' : '任务')
  }, [t?.id, initialTeam, initialFocus])
  if (!s)
    return (
      <div className="sat" role="status">
        {readError || '正在读取工作区…'}
        {readError && <Action onClick={() => void refresh()}>重试</Action>}
      </div>
    )
  const { data, workspaces } = s
  const waiting = new Set<string>(interactions.keys())
  const sessions = s.sessions.map((r) => (!r.pending && waiting.has(r.id) ? { ...r, pending: 1 } : r))
  const row = (id: string) => sessions.find((r) => r.id === id)
  const dir = (id: string) => workspaces.find((w) => w.id === id)?.title ?? '不可用'
  const select = (id: string) => {
    choose(id)
    picked.set(sid, id)
    edit(undefined)
    page('')
    expand('')
  }
  const cmd = (q: Command) => run({ team: t?.id, ...q })
  const form = (type: Modal['type'], id?: string, reference?: string) => {
    warn('')
    notify('')
    const active = document.activeElement
    const label = active instanceof HTMLButtonElement ? buttonLabel(active) : ''
    const buttons = Array.from(root.current?.querySelectorAll('button') ?? []).filter(
      (x) => buttonLabel(x) === label,
    )
    restore.current = {
      label,
      index: Math.max(
        0,
        buttons.findIndex((x) => x === active),
      ),
      top: root.current?.scrollTop ?? 0,
    }
    edit({ type, id, reference })
  }
  async function wakeSession(id: string) {
    try {
      const r = await remote.workflow({ action: 'wake', sid: id, revision: data.revision })
      if (!r.ok) throw r.error
      if (r.value.ok) notify(r.value.note)
      else warn(r.value.note)
      await refresh()
    } catch {
      warn('未能唤醒会话，请刷新后重试')
    }
  }
  const members = t?.members ?? []
  const roots = t ? missionsOf(t) : []
  const currentRoots = roots.filter((r) => !r.archived)
  const tasks = t?.tasks.filter((a) => !roots.some((r) => r.archived && r.id === a.mission)) ?? []
  const chosen = currentRoots.find((r) => r.id === scope)
  const focusedRoot = currentRoots.find((r) => r.steps.some((a) => a.id === focus))
  const scopeRoot = chosen
  const total = currentRoots.reduce((n, r) => n + r.steps.length, 0)
  const done = currentRoots.reduce((n, r) => n + r.completedSteps, 0)
  const canAssign = members.some((m) => m.level === 'work' || m.level === 'manage')
  const member = (id: string) => members.find((m) => m.sid === id)
  const who = (id: string) => participant(id, members, row, dir)
  const approvals = sessions.filter((r) => r.pending && (r.wid === wid || !!member(r.id)))
  const decisions = tasks.filter(
    (a) =>
      (a.vacancy && a.phase === 'blocked') || needsPlan(a) || a.phase === 'review' || a.phase === 'unknown',
  )
  const pendingJobs = data.jobs.filter((j) => j.tid === t?.id && j.phase !== 'received')
  const pendingRoots = currentRoots.filter((r) => r.hold || (r.ready && !r.accepted && r.id !== 'legacy'))
  const count = decisions.length + approvals.length
  const recent = roundTasks(tasks, t?.chatAt ? t.chatAt - 5 : undefined)
  const visible = scopeRoot?.steps ?? (all ? tasks : recent)
  function session(r: Row, suffix?: string) {
    const m = member(r.id),
      e = r.engine ?? engine(r.provider),
      paused = data.paused.includes(r.id),
      hold = data.workflows?.holds.find((h) => h.sid === r.id)
    const health = r.archived
      ? '已归档'
      : r.pending
        ? '待审批'
        : r.running
          ? '运行中'
          : hold
            ? hold.reason === 'quota'
              ? '额度暂停'
              : '队列暂缓'
            : paused
              ? '队列暂停'
              : '空闲'
    const info = [names[e], r.model || '默认', dir(r.wid), m && roleNames[m.level], health, suffix]
      .filter(Boolean)
      .join(' · ')
    const role = t?.leader === r.id ? '主代理' : m && m.role !== r.title ? m.role : suffix
    const expanded = expandedMember === r.id
    return (
      <div className="sat-item sat-member" key={'member:' + r.id}>
        <SessionName
          r={r}
          info={info}
          open={open}
          rename={async (id, title) => {
            await renameSession(decisionHost.sessions, id, title)
            await refresh()
          }}
        />
        {role && <small title={role}>{role}</small>}
        <span
          className="sat-indicator"
          title={info}
          role="img"
          aria-label={health}
          data-icon={r.running ? 'running' : undefined}
        >
          <Glyph
            name={
              r.archived
                ? 'lock'
                : r.pending
                  ? '审批'
                  : r.running
                    ? 'running'
                    : paused || hold
                      ? 'pause'
                      : 'idle'
            }
          />
        </span>
        {m && m.level !== 'read' && !r.archived && (
          <IconAction
            name="消息"
            label={'发消息给 ' + who(r.id)}
            onClick={() => {
              show('消息')
              if (draft.trim() && target !== r.id) {
                notify('已有消息草稿，请先选择收件人')
                return
              }
              address(r.id)
            }}
          />
        )}
        {!m && !r.archived && (
          <IconAction
            name="plus"
            label={['引用会话', r.title, suffix].filter(Boolean).join(' · ')}
            onClick={() => form('member', undefined, r.id)}
          />
        )}
        <Action
          className="sat-icon sat-options"
          aria-expanded={expanded}
          title="管理会话"
          aria-label={'管理 ' + r.title}
          onClick={() => more(expanded ? '' : r.id)}
        >
          <Glyph name="down" />
        </Action>
        {expanded && (
          <div className="sat-actions">
            <small>{info}</small>
            {hold && (
              <IconAction
                name="wake"
                label={'提前唤醒 ' + r.title + '，解除限额和定时暂缓'}
                onClick={() => void wakeSession(r.id)}
              />
            )}
            {m && (
              <>
                <Action
                  className="sat-icon"
                  title={paused ? '恢复队列' : '暂停队列'}
                  aria-label={paused ? '恢复队列' : '暂停队列'}
                  onClick={() => cmd({ action: 'queue', sid: r.id, flag: !paused })}
                >
                  <Glyph name={paused ? 'play' : 'pause'} />
                </Action>
                <RemoveMember sid={r.id} cmd={cmd} />
              </>
            )}

            {!r.archived && (
              <Action
                className="sat-icon"
                title="交接"
                aria-label="交接"
                onClick={() => form('handoff', r.id)}
              >
                <Glyph name="handoff" />
              </Action>
            )}
            {m && !r.archived && <MemberFields m={m} cmd={cmd} />}
          </div>
        )}
      </div>
    )
  }
  function task(a: Task) {
    const action = (action: Command['action']) =>
      cmd({
        action,
        task: a.id,
        revision: data.revision,
        deliveryVersion: a.phase === 'review' ? (a.deliveryVersion ?? 0) : undefined,
      })
    const ready = ['ready', 'blocked'].includes(a.phase)
    const vacancy = ready && a.vacancy
    const state = taskState(a)
    const listed = tab === '任务'
    const unfolded = focus === a.id || tab === '任务详情'
    const decisions = (
      <div className="sat-decide">
        {!vacancy && needsPlan(a) && (
          <>
            <Action disabled={busy} title="拒绝执行此步骤" onClick={() => action('reject')}>
              拒绝
            </Action>
            <Action disabled={busy} title="批准执行此步骤" onClick={() => action('approve')}>
              批准
            </Action>
          </>
        )}
        {a.phase === 'review' && (
          <>
            <Action onClick={() => form('reject', a.id)}>退回</Action>
            <Action className="main" disabled={busy} onClick={() => action('approve')}>
              通过
            </Action>
          </>
        )}
        {['failed', 'unknown', 'cancelled'].includes(a.phase) && (
          <IconAction label="重试" name="refresh" onClick={() => form('retry', a.id)} />
        )}
      </div>
    )
    return (
      <section
        className="sat-task"
        ref={listed && unfolded ? expandedStep : undefined}
        key={a.id}
        data-phase={needsPlan(a) ? 'plan' : a.phase}
      >
        <div className={listed ? 'sat-step-head' : 'sat-line'}>
          <span
            key={state.icon}
            className="sat-indicator"
            role="img"
            title={state.label}
            aria-label={state.label}
            data-icon={state.icon}
          >
            <Glyph name={state.icon} solid />
          </span>
          <Action
            className="link sat-grow sat-title"
            title={(unfolded ? '收起' : '展开') + '任务详情 · ' + a.title + ' · ' + state.label}
            aria-label={a.title}
            aria-expanded={a.id === focus}
            onClick={() => (tab === '任务详情' ? dismiss() : expand(a.id === focus ? '' : a.id))}
          >
            <span>{a.title}</span>
            <Glyph name="down" />
          </Action>
          <Action
            className="link sat-assignee"
            title={vacancy ? '待分配 · ' + vacancy.role : '打开执行会话 · ' + who(a.sid)}
            disabled={!row(a.sid)}
            onClick={() => open(a.sid)}
          >
            <AgentIcon agent={a.vacancy?.engine ?? engine(row(a.sid)?.provider ?? '')} />
            <span>{a.vacancy?.role ?? who(a.sid)}</span>
          </Action>
          {!listed && decisions}
        </div>
        {listed && unfolded && (
          <div className="sat-step-decision">
            <small>{state.label}</small>
            {decisions}
          </div>
        )}
        {vacancy && (!listed || unfolded) && (
          <div className="sat-vacancy">
            <strong>缺少「{vacancy.role}」会话</strong>
            <p>建议使用 {names[vacancy.engine]}。只阻塞本任务及其后续依赖。</p>
            <div className="sat-line">
              <Action className="main" onClick={() => form('spawn', a.id)}>
                创建并分配
              </Action>
              <Action onClick={() => form('member', a.id)}>引用已有会话</Action>
              <Action onClick={() => form('assign', a.id)}>改派给成员</Action>
            </div>
          </div>
        )}
        {(a.phase === 'waiting' || (a.phase === 'running' && !!row(a.sid)?.pending)) &&
          tab === '任务详情' &&
          a.sid && <PendingCard key={a.sid} id={a.sid} host={decisionHost} open={() => open(a.sid)} />}
        {unfolded && (
          <div className="sat-details">
            {!!a.deps.length && (
              <p>依赖 {a.deps.map((id) => t?.tasks.find((x) => x.id === id)?.title).join('、')}</p>
            )}
            {a.description && <p>{a.description}</p>}
            {a.note && <p>{a.note}</p>}
            {a.result && <pre>{a.result}</pre>}
            {a.proof && (
              <details>
                <Disclosure title="工具输出摘录">工具输出摘录</Disclosure>
                <pre>{a.proof}</pre>
              </details>
            )}
            <StepRecords a={a} groups={roots} cmd={cmd} revision={data.revision} />
            <details className="sat-meta">
              <Disclosure title="执行信息">执行信息</Disclosure>
              <small>
                {reviewNames[a.review]} · 优先级 {a.priority} · 尝试 {a.attempt} 次 · 写入{' '}
                {a.files.join('，') || '未声明'}
              </small>
            </details>
            <div className="sat-line">
              {!vacancy && (ready || a.phase === 'failed') && (
                <IconAction label="修改分工与依赖" name="关系" onClick={() => form('assign', a.id)} />
              )}
              {ready && (
                <Action
                  disabled={a.priority >= 999}
                  onClick={() => cmd({ action: 'priority', priority: a.priority + 1, task: a.id })}
                >
                  提高优先级
                </Action>
              )}
              {!['done', 'failed', 'cancelled'].includes(a.phase) && (
                <Action onClick={() => action('interrupt')}>
                  {a.phase === 'running' ? '中断' : '取消任务'}
                </Action>
              )}
            </div>
          </div>
        )}
      </section>
    )
  }
  const planApproval = t && (
    <PlanApproval
      key={t.id}
      team={t}
      busy={busy}
      change={(flag) => void cmd({ action: 'autoApprovePlans', flag, revision: data.revision })}
    />
  )
  const current = tasks.find((a) => a.id === focus)
  const person = current ? row(current.sid) : focus.startsWith('session:') ? row(focus.slice(8)) : undefined
  const receipt = t?.messages.at(-1)
  const slots = t ? vacancies(t) : []
  const leader = t && row(t.leader)
  function nextAction() {
    if (t && t.leader !== sid) {
      if (leader && !leader.archived)
        return { label: '打开主控会话 · ' + leader.title, action: () => (openTeam ?? open)(leader.id, t.id) }
      return { label: '请在设置中指定主代理', action: () => show('设置') }
    }
    if (t?.paused || t?.mode === 'manual')
      return {
        label: t.paused ? '在设置中恢复派发' : '在设置中启用协作或自主模式',
        action: () => show('设置'),
      }
    if (t && (t.name.includes('】') || led.filter((x) => x.name === t.name).length > 1))
      return { label: '团队名称无法唯一识别，请修改', action: () => form('rename') }
    if (data.workflows?.holds.some((h) => h.sid === sid))
      return { label: '提前唤醒当前会话', action: () => void wakeSession(sid) }
    if (data.paused.includes(sid))
      return { label: '恢复当前会话队列', action: () => void cmd({ action: 'queue', sid, flag: false }) }
  }
  const redirect = nextAction()
  const begin = (options: Formation = {}, mission?: string) => {
    if (redirect) {
      redirect.action()
      return false
    }
    const prefix = teamDraft(t?.name, options, mission)
    if (!start(prefix)) {
      warn('已保留草稿。如需继续，请在原生输入框开头添加「' + prefix + '」')
      return false
    }
    // Let the native composer retain focus instead of focusing the closed drawer trigger.
    page('')
    expand('')
    warn('')
    notify(
      mission
        ? '在下方补充主任务要求'
        : options.only
          ? '在下方描述所需成员，发送后只编队'
          : '在下方补充目标，发送后开始编排',
    )
    return true
  }
  const waitingPlan =
    !!t && data.jobs.some((j) => j.tid === t.id && j.plan && ['queued', 'sent'].includes(j.phase))
  const planHint = waitingPlan
    ? '主代理正在规划'
    : t?.paused
      ? '恢复派发后可请主代理规划'
      : !t?.goal
        ? '请先在设置中填写团队目标'
        : ''
  const tools: Flyout[] = ['成员', '任务', '消息', '审批', '设置']
  return (
    <div
      className="sat sat-map"
      data-team-panel=""
      ref={root}
      onKeyDown={(e) => {
        if (
          !modal &&
          tab &&
          e.key === 'Escape' &&
          !e.nativeEvent.isComposing &&
          !e.defaultPrevented &&
          e.currentTarget.contains(e.target as Node)
        ) {
          e.preventDefault()
          e.stopPropagation()
          dismiss()
        } else if (
          modal &&
          e.key === 'Escape' &&
          !e.nativeEvent.isComposing &&
          !busy &&
          !e.defaultPrevented
        ) {
          e.preventDefault()
          e.stopPropagation()
          warn('')
          edit(undefined)
        }
      }}
    >
      <div className="sat-inner">
        <div role="status" className="sat-feedback" aria-live="polite">
          {(busy || notice) && (
            <span
              key={busy ? 'busy' : notice}
              aria-label={busy ? '正在处理' : undefined}
              data-icon={busy ? 'running' : 'check'}
            >
              <Glyph name={busy ? 'running' : 'check'} />
              {!busy && notice}
            </span>
          )}
        </div>
        <header className="sat-line">
          <div className="sat-grow">
            <small className="sat-path" title={dir(wid)}>
              <Glyph name="folder" />
              <span>{dir(wid)}</span> /
            </small>
            {teams.length ? (
              <Choice
                label="选择团队"
                disabled={!!modal || busy}
                value={t?.id ?? ''}
                onChange={select}
                items={[
                  ...(!led.length ? [{ id: '', label: '当前会话 · 发起编队' }] : []),
                  ...teams.map((x) => ({
                    id: x.id,
                    label: x.name + (x.wid !== wid ? ' · 来自 ' + dir(x.wid) : ''),
                  })),
                ]}
              />
            ) : (
              <span>会话协作</span>
            )}
            {currentRoots.length > 1 && (
              <div className="sat-scope">
                <Choice
                  icon="任务"
                  label="切换主任务"
                  title={'筛选主任务 · ' + (scopeRoot?.title ?? '全部任务')}
                  value={scopeRoot?.id ?? ''}
                  onChange={(id) => {
                    setScope(id)
                    dismiss()
                  }}
                  items={[
                    { id: '', label: '全部任务' },
                    ...currentRoots.map((r) => ({ id: r.id, label: r.title })),
                  ]}
                />
              </div>
            )}
            {t && (
              <small
                className="sat-metrics"
                title={modeNames[t.mode] + ' · 已完成 ' + done + '/' + total + ' 个步骤'}
              >
                <span>{modeNames[t.mode]}</span>
                {t.paused && (
                  <span title="已暂停" role="img" aria-label="已暂停">
                    <Glyph name="pause" />
                  </span>
                )}
                {total ? done + '/' + total : t.members.length + ' 人'}
              </small>
            )}
          </div>
          {!modal && (
            <div className="sat-tools" data-sat-version={s.pluginVersion}>
              {!!currentRoots.length && (
                <IconAction
                  name={tree ? 'graph' : 'outline'}
                  label={tree ? '切换到成员图' : '切换到任务树'}
                  onClick={() => {
                    if (focusedRoot && scopeRoot && focusedRoot.id !== scopeRoot.id) setScope(focusedRoot.id)
                    if (tree && focus && !visible.some((a) => a.id === focus)) showAll(true)
                    if (tab !== '任务详情') page('')
                    place(false)
                    setTree(!tree)
                  }}
                />
              )}
              {t &&
                tools.map((label) => (
                  <Action
                    key={label}
                    aria-label={label}
                    title={(label === tab ? '收起' : '打开') + label + (label === '任务' ? '列表' : '')}
                    aria-expanded={label === tab}
                    onClick={() => (label === tab ? dismiss() : show(label))}
                  >
                    <Glyph name={label as '成员' | '任务' | '消息' | '审批' | '设置'} />

                    {label === '审批' && count > 0 && <b>{count}</b>}
                    {label === '任务' && pendingRoots.length > 0 && <b>{pendingRoots.length}</b>}
                  </Action>
                ))}
              {t && (!!visible.length || !!members.length) && (
                <>
                  <Action
                    className="main"
                    aria-label={redirect?.label ?? '对话编排'}
                    title={redirect?.label ?? '在原生对话中继续编排 · ' + t.name}
                    disabled={!wid || busy}
                    onClick={() => begin()}
                  >
                    <Glyph name={redirect ? 'arrow' : 'chat'} />
                    <span>
                      {redirect
                        ? leader && leader.id !== sid && !leader.archived
                          ? '打开主控'
                          : '调整设置'
                        : '对话编排'}
                    </span>
                  </Action>
                  {!redirect && (
                    <IconAction
                      name="down"
                      label="编队选项"
                      title="只编队、复用历史会话或自动补齐成员"
                      aria-expanded={tab === '编队选项'}
                      onClick={() => (tab === '编队选项' ? dismiss() : show('编队选项'))}
                    />
                  )}
                </>
              )}
            </div>
          )}
        </header>
        {!s.pluginVersion && (
          <div className="sat-runtime" role="status">
            编排界面已更新，核心仍在使用旧版插件。请在会话空闲后重启 DSH。
          </div>
        )}
        {readError && (
          <div className="sat-error" role="alert" tabIndex={-1}>
            {readError}
            <Action onClick={() => void refresh()}>重试</Action>
          </div>
        )}
        {error && (
          <div className="sat-error" role="alert" tabIndex={-1}>
            {error}
            <Action onClick={() => warn('')}>关闭</Action>
          </div>
        )}
        {!wid && <p>请从工作区的主会话打开编排。</p>}
        {!modal && t && !!slots.length && (
          <SeatBar
            key={t.id}
            team={{ ...t, members: t.members.map((m) => m.sid), vacancies: slots }}
            sessions={s.sessions}
            workspaces={s.workspaces}
            remote={remote}
          />
        )}
        {!modal && t && !slots.length && !tasks.length && !!members.length && (
          <div className="sat-ready" role="status">
            <Glyph name={waitingPlan ? 'running' : '成员'} />
            <span>
              {waitingPlan
                ? '主代理正在规划'
                : receipt?.from === 'system' && receipt.to === 'user'
                  ? receipt.text.includes('待补齐') || receipt.text.startsWith('现有 ')
                    ? '现有 ' + t.members.length + ' 名成员，尚未派发任务'
                    : receipt.text
                  : t.goal || '尚未派发任务，可在主控对话中继续编排'}
            </span>
            {t.goal && !waitingPlan && !redirect && (
              <Action
                className="link"
                title={'按团队目标规划 · ' + t.goal}
                disabled={busy}
                onClick={() => cmd({ action: 'propose' })}
              >
                <Glyph name="plan" /> 按目标规划
              </Action>
            )}
          </div>
        )}
        {modal ? (
          <Editor
            key={modal.type}
            {...{ modal, s, t, sid, wid, run, query, open, select, busy, groups }}
            close={(saved) => {
              if (!saved) warn('')
              edit(undefined)
            }}
          />
        ) : !t ? (
          self &&
          wid && (
            <TeamStart
              self={self}
              waiting={s.planningSessions?.includes(self.id)}
              row={row}
              start={begin}
              redirect={redirect}
              manage={() => show('成员')}
              manual={() => form('team')}
            />
          )
        ) : (
          <div
            key={t.id}
            className="sat-team"
            onClick={(e) => {
              if (tab && !(e.target as Element).closest('button,aside,.sat-outline')) dismiss()
            }}
          >
            {tree && currentRoots.length > 0 ? (
              <TaskOutline
                key={scopeRoot?.id ?? 'all'}
                roots={scopeRoot ? [scopeRoot] : currentRoots}
                row={row}
                who={who}
                focus={focus}
                inspect={(a) => {
                  if (tab === '任务详情' && a.id === focus) return dismiss()
                  expand(a.id)
                  show('任务详情')
                }}
              />
            ) : (
              <Canvas
                key={String(all) + t.chatAt + (scopeRoot?.id ?? '')}
                remote={remote}
                open={open}
                team={{ ...t, tasks: visible }}
                includeRoster={!scopeRoot && all}
                row={row}
                dir={dir}
                who={who}
                inspectingMember={tab === '执行会话'}
                approve={(a, side) => {
                  expand(a.id)
                  show(row(a.sid)?.pending || a.phase === 'waiting' ? '会话请求' : '任务详情', side)
                }}
                active={focus}
                toggle={
                  scopeRoot || recent.length === tasks.length ? undefined : (
                    <Action
                      title={all ? '聚焦最新一轮和未结束任务' : '展开所有历史任务'}
                      onClick={() => showAll(!all)}
                    >
                      <Glyph name={all ? 'focus' : 'history'} />
                      <span>{all ? '聚焦本轮' : '全部 ' + tasks.length + ' 项'}</span>
                    </Action>
                  )
                }
                inspect={(id, next, side) => {
                  if (tab === next && focus === id) return dismiss()
                  if (focus !== id) more('')
                  expand(id)
                  show(next, side)
                }}
                empty={
                  self && (
                    <TeamStart
                      team={t}
                      self={self}
                      row={row}
                      start={begin}
                      manage={() => show('成员')}
                      manual={() => form('team')}
                      redirect={redirect}
                      waiting={waitingPlan}
                      propose={
                        t.goal && !busy && !redirect ? () => void cmd({ action: 'propose' }) : undefined
                      }
                    />
                  )
                }
              />
            )}
            {tab && (
              <div
                className={'sat-dock' + (left ? ' sat-left' : '') + (wide ? ' sat-wide' : '')}
                key={tab + (tab === '执行会话' || tab === '任务详情' || tab === '会话请求' ? focus : '')}
              >
                <aside className="sat-fly sat-page" role="dialog" aria-label={tab}>
                  <div className="sat-fly-head">
                    <strong>{tab}</strong>
                    {tab === '消息' && <small>{t.messages.length}</small>}
                    {tab === '任务' && (
                      <>
                        {!!total && (
                          <span className="sat-completion">
                            <small aria-label={'已交付 ' + done + ' / ' + total}>
                              {total ? done + '/' + total : t.members.length + ' 人'}
                            </small>
                            <progress aria-label="任务完成进度" value={done} max={total} />
                          </span>
                        )}
                        <div className="sat-task-tools">
                          {t.leader && t.mode !== 'manual' && (
                            <IconAction
                              name={waitingPlan ? 'running' : 'plan'}
                              label={planHint || '请主代理规划'}
                              aria-busy={waitingPlan}
                              aria-disabled={busy || !!planHint}
                              onClick={() => {
                                if (!busy && !planHint) void cmd({ action: 'propose' })
                              }}
                            />
                          )}
                          {!!tasks.length && (
                            <IconAction
                              name="bell"
                              label="等待通知"
                              title="设置任务完成通知"
                              onClick={() => form('wait')}
                            />
                          )}
                          <IconAction
                            name="plus"
                            label="添加任务"
                            title={canAssign ? '手动添加任务' : '请先添加有协作权限的成员'}
                            aria-disabled={!canAssign}
                            onClick={() => {
                              if (canAssign) form('task')
                            }}
                          />
                        </div>
                      </>
                    )}
                    <Action
                      className="sat-icon"
                      aria-label={wide ? '还原面板' : '放大面板'}
                      title={wide ? '还原面板' : '放大面板'}
                      onClick={() => setWide(!wide)}
                    >
                      <Glyph name={wide ? 'restore' : 'fit'} />
                    </Action>
                    <Action
                      className="sat-close sat-icon"
                      title="关闭面板"
                      aria-label="关闭面板"
                      onClick={dismiss}
                    >
                      <Glyph name="close" />
                    </Action>
                  </div>
                  {tab === '编队选项' && <FormationActions team={t} start={begin} />}
                  {tab === '会话请求' && person && (
                    <>
                      <strong>
                        {who(person.id)} · {dir(person.wid)}
                      </strong>
                      {person.pending || current?.phase === 'waiting' ? (
                        <PendingCard
                          key={person.id}
                          id={person.id}
                          host={decisionHost}
                          open={() => open(person.id)}
                        />
                      ) : (
                        <p>此会话已没有待处理的请求。</p>
                      )}
                    </>
                  )}
                  {tab === '任务详情' && current && (
                    <>
                      {task(current)}
                      <div className="sat-line sat-related">
                        {person && (
                          <IconAction
                            label="追加要求并唤醒"
                            name="wake"
                            onClick={() => {
                              link(current.id)
                              address(current.sid)
                              show('消息')
                            }}
                          />
                        )}
                        {person && (
                          <IconAction
                            label="成员与子代理"
                            name="成员"
                            onClick={() => show('执行会话', left)}
                          />
                        )}
                        <IconAction
                          label="关联消息"
                          name="消息"
                          onClick={() => {
                            link(current.id)
                            address('')
                            show('消息')
                          }}
                        />
                      </div>
                    </>
                  )}
                  {tab === '执行会话' && person && (
                    <>
                      {session(person)}
                      <Children sid={person.id} query={query} open={open} />
                      <h3>负责的任务</h3>
                      {!tasks.some((a) => a.sid === person.id) && <small>暂无分配给此成员的任务</small>}
                      {tasks
                        .filter((a) => a.sid === person.id)
                        .map((a) => (
                          <Action
                            key={a.id}
                            className="link sat-owned"
                            title={a.title + ' · ' + taskState(a).label}
                            aria-label={a.title + ' · ' + taskState(a).label}
                            onClick={() => {
                              expand(a.id)
                              show('任务详情', left)
                            }}
                          >
                            <Glyph name={taskState(a).icon} solid />
                            <span>{a.title}</span>
                          </Action>
                        ))}
                    </>
                  )}
                  {tab === '任务' && (
                    <>
                      {!roots.length && (
                        <div className="sat-empty">
                          <h3>还没有任务</h3>
                          <p>在主控对话中描述目标，团队会拆分任务并匹配成员。</p>
                          <Action onClick={() => begin()}>{redirect?.label ?? '输入目标'}</Action>
                          <Action onClick={() => show('成员')}>管理成员</Action>
                        </div>
                      )}
                      {roots.map((root) => (
                        <MissionItem
                          key={root.id}
                          root={root}
                          data={data}
                          team={t}
                          showProgress={roots.length > 1 || root.steps.length > 1}
                          supplement={
                            t.leader === sid && !t.paused && t.mode !== 'manual'
                              ? () => begin({}, root.id)
                              : undefined
                          }
                          task={task}
                          cmd={cmd}
                          selected={
                            root.id === (scopeRoot ?? focusedRoot)?.id ||
                            (roots.length === 1 && !root.archived)
                          }
                          locate={() => {
                            setScope(root.id)
                            setTree(true)
                            page('')
                            if (focusedRoot?.id !== root.id) expand('')
                          }}
                        />
                      ))}
                      {t.waits.map((w) => (
                        <p key={w.sid}>
                          {who(w.sid)} 正在等待 {w.ids.length} 项任务，截止{' '}
                          {new Date(w.until).toLocaleString()}
                        </p>
                      ))}
                    </>
                  )}
                  {tab === '成员' && (
                    <SessionDirectory
                      members={members}
                      sessions={sessions}
                      wid={wid}
                      dir={dir}
                      session={session}
                      search={search}
                      setSearch={setSearch}
                      cmd={cmd}
                      onReference={() => form('member')}
                      onCreate={() => form('spawn')}
                    />
                  )}
                  {tab === '消息' && (
                    <>
                      <MessageList last={t.messages.at(-1)?.id}>
                        {pendingJobs.length > 0 && (
                          <details className="sat-fold">
                            <Disclosure title="投递记录">投递记录 {pendingJobs.length}</Disclosure>
                            {pendingJobs.map((j) => {
                              const state = {
                                queued: ['blocked', '排队'],
                                sent: ['send', '已投递'],
                                unknown: ['unknown', '待核对'],
                                cancelled: ['cancelled', '取消'],
                                received: ['check', '已接收'],
                              } as const
                              const [icon, label] = state[j.phase]
                              return (
                                <details key={j.id}>
                                  <Disclosure title={label}>
                                    <Glyph name={icon} /> {who(j.sid)} · {label}
                                  </Disclosure>
                                  <p>{j.body}</p>
                                </details>
                              )
                            })}
                          </details>
                        )}
                        {!t.messages.length && (
                          <p className="sat-empty">暂无团队消息。选择成员后，发送会唤醒对方。</p>
                        )}
                        {t.messages.map((m) => (
                          <Post
                            key={m.id}
                            m={m}
                            row={row}
                            who={who}
                            open={open}
                            task={tasks.find((a) => a.id === m.task)}
                            inspect={(id) => {
                              expand(id)
                              showAll(true)
                              show('任务详情')
                            }}
                          />
                        ))}
                      </MessageList>
                      <form
                        className="sat-compose"
                        onSubmit={async (e) => {
                          e.preventDefault()
                          const f = e.currentTarget
                          const v = new FormData(f)
                          if (!draft.trim() || busy) return
                          if (linked && !tasks.some((a) => a.id === linked)) {
                            warn('关联任务已变更，请重新选择。')
                            link('')
                            return
                          }
                          if (
                            target &&
                            target !== '*' &&
                            !members.some((m) => m.sid === target && m.level !== 'read')
                          ) {
                            warn('接收者已变更，请重新选择成员。')
                            address('')
                            return
                          }
                          if (
                            await cmd({
                              action: 'message',
                              sid: target || undefined,
                              text: String(v.get('body')),
                              task: linked || undefined,
                            })
                          ) {
                            setOptions(false)
                            compose('')
                            const log = root.current?.querySelector('[role="log"]')
                            if (log) log.scrollTop = log.scrollHeight
                            link('')
                            address('')
                          }
                        }}
                      >
                        <div className="sat-write">
                          <Action
                            className="sat-icon"
                            type="button"
                            aria-label={target || linked ? '清除收件人与关联任务' : '收件人与关联任务'}
                            title={target || linked ? '清除收件人与关联任务' : '收件人与关联任务'}
                            aria-expanded={options || !!target || !!linked}
                            onClick={() => {
                              if (target || linked) {
                                address('')
                                link('')
                                setOptions(false)
                              } else setOptions(!options)
                            }}
                          >
                            <Glyph name={target || linked ? 'close' : options ? 'down' : 'plus'} />
                          </Action>
                          <textarea
                            name="body"
                            disabled={busy}
                            value={draft}
                            onChange={(e) => compose(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
                                e.currentTarget.form?.requestSubmit()
                            }}
                            rows={1}
                            maxLength={12000}
                            aria-label="消息"
                            placeholder={target ? '发送并唤醒…' : '给团队留言…'}
                            required
                          />
                          <Action
                            type="submit"
                            className="main sat-send"
                            disabled={busy || !draft.trim()}
                            title={(target ? '发送并唤醒' : '发送') + ' · ⌘ / Ctrl + Enter'}
                            aria-label={target ? '发送并唤醒' : '发送'}
                          >
                            <Glyph key={target ? 'wake' : 'send'} name={target ? 'wake' : 'send'} />
                          </Action>
                        </div>
                        {(options || target || linked) && (
                          <div className="sat-recipients">
                            <Choice
                              icon="成员"
                              label="消息接收者"
                              disabled={busy}
                              value={target}
                              onChange={address}
                              items={[
                                { id: '', label: '仅留言' },
                                { id: '*', label: '@全员' },
                                ...members
                                  .filter((m) => m.level !== 'read')
                                  .map((m) => ({
                                    id: m.sid,
                                    label: '@' + who(m.sid),
                                    provider: row(m.sid)?.provider,
                                  })),
                              ]}
                            />
                            <Choice
                              icon="任务"
                              label="关联任务"
                              disabled={busy}
                              name="task"
                              value={linked}
                              onChange={link}
                              items={[
                                { id: '', label: '不关联任务' },
                                ...tasks.map((a) => ({ id: a.id, label: a.title })),
                              ]}
                            />
                          </div>
                        )}
                      </form>
                    </>
                  )}
                  {tab === '审批' && (
                    <>
                      {planApproval}
                      {!count && <p>暂无待处理事项。</p>}
                      {currentRoots
                        .filter(
                          (r) => !r.hold && r.steps.filter((a) => !a.vacancy && needsPlan(a)).length > 1,
                        )
                        .map((r) => (
                          <Action
                            key={r.id}
                            title={'仅批准此组待执行步骤 · ' + r.title}
                            disabled={busy}
                            onClick={() => cmd({ action: 'plan', mission: r.id, revision: data.revision })}
                          >
                            <span className="sat-plan-label">批准计划 · {r.title}</span>
                          </Action>
                        ))}
                      {approvals.map((r) => (
                        <div key={r.id} className="sat-item">
                          {r.title} · {r.pending} 项待处理
                          <PendingCard id={r.id} host={decisionHost} open={() => open(r.id)} />
                        </div>
                      ))}
                      {decisions.map(task)}
                    </>
                  )}
                  {tab === '设置' && (
                    <>
                      <div className="sat-line">
                        <strong className="sat-grow">团队</strong>
                        <IconAction name="plus" label="新建团队" onClick={() => form('team')} />
                        <IconAction name="edit" label="编辑目标" onClick={() => form('rename')} />
                        <IconAction name="bookmark" label="保存模板" onClick={() => form('template')} />
                        <IconAction
                          name={t.paused ? 'play' : 'pause'}
                          label={t.paused ? '恢复派发' : '暂停派发'}
                          onClick={() => cmd({ action: 'pause', flag: !t.paused })}
                        />
                      </div>
                      <p>{t.goal || '暂未设置团队目标'}</p>
                      <div className="sat-config">
                        <label>
                          执行模式
                          <Choice
                            label="执行模式"
                            value={t.mode}
                            disabled={busy}
                            onChange={(mode) => cmd({ action: 'mode', mode: mode as Team['mode'] })}
                            items={modes.map((id) => ({
                              id,
                              label: modeNames[id],
                              detail:
                                id === 'auto'
                                  ? '自动放行新计划，编队时默认补齐缺员'
                                  : id === 'plan'
                                    ? '默认先确认计划，可开启自动审批'
                                    : '由你派发和批准',
                            }))}
                          />
                        </label>
                        <label>
                          主代理
                          <Choice
                            label="主代理"
                            value={t.leader ?? ''}
                            disabled={busy}
                            onChange={(sid) => cmd({ action: 'leader', sid: sid || undefined })}
                            items={[
                              { id: '', label: '无' },
                              ...members
                                .filter((m) => ['manage', 'work'].includes(m.level))
                                .map((m) => ({
                                  id: m.sid,
                                  label: who(m.sid),
                                  provider: row(m.sid)?.provider,
                                })),
                            ]}
                          />
                        </label>
                      </div>
                      {planApproval}
                      <label>
                        新成员默认内核
                        <Choice
                          label="新成员默认内核"
                          disabled={busy}
                          value={t.memberProvider ?? ''}
                          placeholder="当前内核不可用，请重新选择"
                          items={[
                            { id: '', label: '自动 · 按建议或当前会话' },
                            ...s.providers.map((p) => providerOption(p, groups)),
                          ]}
                          onChange={(provider) =>
                            cmd({ action: 'memberProvider', provider: provider || undefined })
                          }
                        />
                      </label>
                      <p>自主模式允许管理成员直接派发。变更主代理会授予管理权限，原成员保留已有授权。</p>
                      {data.templates.map((x) => (
                        <div key={x.id} className="sat-line">
                          {x.name} · {x.roles.length} 个角色
                          <Action onClick={() => form('forget', x.id)}>删除模板</Action>
                        </div>
                      ))}
                      <details className="sat-fold">
                        <Disclosure title="团队限制">团队限制</Disclosure>
                        <p>已报告 {t.used} token。0 表示不限，未上报的用量无法计入。</p>
                        <LimitsForm limits={t.limits} team={t.id} run={run} />
                      </details>
                      <details className="sat-fold">
                        <Disclosure title="全局限制">全局限制</Disclosure>
                        <LimitsForm limits={data.limits} run={run} />
                      </details>
                      <details className="sat-fold">
                        <Disclosure title="停止与解散">停止与解散</Disclosure>
                        <Action className="danger" onClick={() => form('stop')}>
                          停止团队
                        </Action>
                        <Action className="danger" onClick={() => form('disband')}>
                          解散团队
                        </Action>
                      </details>
                    </>
                  )}
                </aside>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
