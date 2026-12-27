import { SeatBar, onSeatsChanged } from './seat-bar.tsx'
import type { RenameSession } from './member.tsx'
import { RequestDesk, type OpenTeam, type BotViews } from './desk.tsx'
import { Navigation, SidebarTip } from './navigation.tsx'
import type { BridgeNavigation } from './client-state.ts'
import type { TeamRemote } from '../shared/remote.ts'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { ParallelPanel } from './parallel.tsx'
import { Workflows } from './workflow.tsx'
import { useEffect, useId, useRef, useState } from 'react'
import type { PanelInfo, UsePanelInfo } from '@deepseek-ai/dsh-client-ui-layout/client'
import { filterOverview, type Overview } from '../shared/overview.ts'
import { engine, names } from '../shared/schema.ts'
import { TeamSettings } from './team-settings.tsx'
import { agentModelLabel } from './kernels.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'

const tools = [
  { label: '并行方案', icon: 'horizontal' },
  { label: '工作流与队列', icon: '关系' },
] as const

export const homeId = 'dsh-super-agent-team'
export const boardView = 'super-agent-team'
type Props = BotViews & {
  from?: { sid: string }
  consumed: () => void
  remote: TeamRemote
  bridge?: BridgeNavigation
  catalog: () => Promise<RemoteResult<ModelCatalog>>
  rename: RenameSession
  open: OpenTeam
  startSession: () => void
}

export function TeamMark({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.7"
      aria-hidden="true"
    >
      <path d="M10 8 6.5 14M14 8l3.5 6M8 17h8" />
      <circle cx="12" cy="5.5" r="3.25" />
      <circle cx="5" cy="17" r="3.25" />
      <circle cx="19" cy="17" r="3.25" />
    </svg>
  )
}

export function SidebarMark({ size }: { size: number }) {
  return (
    <SidebarTip size={size} label="打开团队总览与设置">
      <TeamMark size={size} />
    </SidebarTip>
  )
}

export function Home({ usePanelInfo, ...props }: Props & { usePanelInfo: UsePanelInfo }) {
  const active = usePanelInfo((s: PanelInfo) => s.activePanelId === homeId)
  const [tool, setTool] = useState<number>()
  const heading = useRef<HTMLHeadingElement>(null)
  const launcher = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (tool !== undefined) heading.current?.focus()
    else launcher.current?.focus()
  }, [tool])
  const [tab, setTab] = useState(0)
  useEffect(() => {
    if (!props.from) return
    setTool(undefined)
    setTab(0)
  }, [props.from])
  const id = useId()
  return (
    <div hidden={!active} className="sat-frame">
      <Navigation title="Agent 团队" labels={['总览', '设置']} tab={tab} select={setTab} id={id} />

      <div role="tabpanel" tabIndex={0} hidden={tab !== 0} id={id + 0} aria-labelledby={id + 'tab0'}>
        <div className="sat-dashboard-holder" hidden={tool !== undefined}>
          <Dashboard
            {...props}
            active={active && tab === 0 && tool === undefined}
            launch={(index, target) => {
              launcher.current = target
              setTool(index)
            }}
          />
        </div>
        {tool !== undefined && (
          <div className="sat sat-home sat-dashboard sat-utility">
            <div className="sat-home-actions">
              <IconAction name="back" label="返回团队总览" onClick={() => setTool(undefined)} />
              <h2 ref={heading} tabIndex={-1}>
                {tools[tool]?.label}
              </h2>
            </div>
            {tool === 0 && <ParallelPanel remote={props.remote} open={props.open} catalog={props.catalog} />}
            {tool === 1 && <Workflows remote={props.remote} open={props.open} />}
          </div>
        )}
      </div>
      <div role="tabpanel" tabIndex={0} hidden={tab !== 1} id={id + 1} aria-labelledby={id + 'tab1'}>
        {tab === 1 && active && (
          <TeamSettings remote={props.remote} open={props.open} bridge={props.bridge} />
        )}
      </div>
    </div>
  )
}

function Dashboard({
  remote,
  bridge,
  rename,
  schedules,
  chat,
  active,
  open,
  startSession,
  launch,
  from,
  consumed,
}: Props & { active: boolean; launch: (i: number, button: HTMLElement) => void }) {
  const [board, setBoard] = useState<Overview>()
  const [loadedFrom, ready] = useState<typeof from>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [count, refresh] = useState(0)
  useEffect(() => onSeatsChanged(() => refresh((n) => n + 1)), [])
  const [limit, setLimit] = useState(20)
  const [sessionQuery, findSession] = useState('')
  const [attention, setAttention] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let reading = false
    async function load(manual = false) {
      if (reading || controller.signal.aborted) return
      clearTimeout(timer)
      if (document.hidden && !manual) return
      reading = true
      if (manual) setBusy(true)
      try {
        const response = await remote.overview({}, controller.signal)
        if (controller.signal.aborted) return
        if (response.ok) {
          setBoard(response.value)
          ready(from)
        }
        setError(!response.ok)
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        reading = false
        if (!controller.signal.aborted) {
          setBusy(false)
          timer = setTimeout(() => void load(), 5000)
        }
      }
    }
    const visibility = () => void load()
    document.addEventListener('visibilitychange', visibility)
    void load(true)
    return () => {
      clearTimeout(timer)
      controller.abort()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [active, count, remote, from])

  const { teams, sessions, space, byId } = filterOverview(
    board ?? { sessions: [], workspaces: [], teams: [] },
    sessionQuery,
  )
  const pending = teams.filter((t) => t.attention)
  const visible = attention ? pending : teams
  const search = (value: string) => {
    findSession(value)
    setLimit(20)
    setAttention(false)
  }
  const workspace = (
    <div className="sat-workspace">
      <div className="sat-home-actions" aria-busy={busy}>
        <div className="sat-home-search">
          <Glyph name="search" />
          <input
            ref={input}
            value={sessionQuery}
            aria-label="搜索工作区会话"
            placeholder="搜索会话、工作区或内核"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                search('')
                e.stopPropagation()
              }
            }}
          />
          {sessionQuery && (
            <IconAction
              name="close"
              label="清空搜索"
              onClick={() => {
                search('')
                input.current?.focus()
              }}
            />
          )}
        </div>
        {bridge && (
          <IconAction
            name="history"
            label="在 Agent 内核中导入历史会话"
            onClick={() => bridge.open('history')}
          />
        )}
        {tools.map(({ label, icon }, index) => (
          <IconAction
            key={label}
            name={icon}
            label={label}
            onClick={(event) => launch(index, event.currentTarget)}
          />
        ))}
        <IconAction
          name={busy ? 'running' : 'refresh'}
          label={busy ? '正在刷新' : '刷新团队与会话'}
          disabled={busy}
          onClick={() => refresh((v) => v + 1)}
        />
        <Action
          className="main"
          title="打开 DSH 新会话，选择内核后可直接对话或发起编队"
          onClick={startSession}
        >
          <Glyph name="plus" />
          新会话
        </Action>
      </div>
      <div className="sat-session-list">
        <div className="sat-home-section">
          <h2>
            工作区会话 <span>{sessions.length}</span>
          </h2>
        </div>
        {sessions.slice(0, limit).map((r) => (
          <div className="sat-home-row" key={r.id}>
            <Action className="sat-row-content" title={'继续对话 · ' + r.title} onClick={() => open(r.id)}>
              <AgentIcon agent={r.engine ?? engine(r.provider)} />
              <span className="sat-home-copy">
                <strong>{r.title}</strong>
                <small>
                  {space(r.wid)} · {names[r.engine ?? engine(r.provider)]}
                  {r.model &&
                    ' · ' +
                      (agentModelLabel(r.provider, r.model) ??
                        (r.model === 'default' ? '默认模型' : r.model))}
                </small>
              </span>
              {!!r.pending ? <span className="sat-queue">待答复</span> : r.running && <span>运行中</span>}
            </Action>
            <IconAction
              name="graph"
              label={(r.blank ? '选择编队方式 · ' : '从此会话进入编排 · ') + r.title}
              onClick={() => open(r.id, '', r.blank)}
            />
          </div>
        ))}
        {!sessions.length && <p>{sessionQuery.trim() ? '没有匹配的工作区会话' : '还没有可用的工作区会话'}</p>}
        {sessions.length > limit && (
          <button className="sat-home-more" onClick={() => setLimit(limit + 20)}>
            显示更多会话
          </button>
        )}
      </div>
    </div>
  )
  const notice = (
    <>
      {error && (
        <div className="sat-home-error" role="alert">
          {board ? '刷新失败，仍显示上次结果' : '暂时无法读取团队和会话，请检查 DSH 连接或重启核心。'}
          <button disabled={busy} onClick={() => refresh((v) => v + 1)}>
            重试
          </button>
        </div>
      )}
      {!board && !error && <p role="status">正在读取团队和会话…</p>}
    </>
  )
  if (board?.desk) {
    return (
      <div className="sat-dashboard sat-desk-wrap">
        <RequestDesk
          key={board.desk.ownerKey}
          from={loadedFrom === from ? from : undefined}
          consumed={consumed}
          chat={chat}
          schedules={schedules}
          desk={board.desk}
          rename={async (sid, title) => {
            await rename(sid, title)
            refresh((v) => v + 1)
          }}
          board={board}
          workspace={workspace}
          notice={notice}
          startSession={startSession}
          busy={busy}
          error={error}
          active={active}
          remote={remote}
          open={open}
          refresh={() => refresh((v) => v + 1)}
        />
      </div>
    )
  }
  return (
    <div className="sat sat-home sat-dashboard">
      {notice}
      {board && (
        <>
          <>
            <div className="sat-home-section">
              <h2>
                我的团队 <span>{teams.length}</span>
              </h2>
              {(!!pending.length || attention) && (
                <Action
                  className="sat-queue"
                  aria-pressed={attention}
                  title={attention ? '显示全部团队' : '只看需要你处理的团队'}
                  onClick={() => setAttention(!attention)}
                >
                  <Glyph name="bell" />
                  待处理 {pending.length}
                </Action>
              )}
            </div>
            {!visible.length && (
              <div className="sat-empty-teams">
                {attention ? (
                  '当前没有待处理的团队'
                ) : sessionQuery.trim() ? (
                  '没有匹配的团队'
                ) : (
                  <>
                    <strong>从一次对话开始</strong>
                    <p>
                      在工作区会话中点编排图标，或直接输入「只编队：前后端各一人，缺员自动补齐」。要立即分配工作，用「编排：」写下目标。
                    </p>
                  </>
                )}
              </div>
            )}
            {visible.map((t) => {
              const owner = byId.get(t.leader)
              const ready = owner?.wid === t.wid
              const target = ready ? t.leader : t.members.find((sid) => byId.get(sid)?.wid === t.wid)
              const status =
                t.reason ||
                (t.paused
                  ? '已暂停'
                  : t.running
                    ? '执行中'
                    : !t.total
                      ? '待命'
                      : t.done === t.total
                        ? '已交付'
                        : '未完成')
              return (
                <div key={t.id} className="sat-home-row">
                  <Action
                    className="sat-row-content"
                    disabled={!target}
                    title={target ? '查看编排 · ' + t.name : '当前工作区没有可打开的成员会话'}
                    aria-label={'查看团队编排 · ' + t.name}
                    onClick={() => target && open(target, t.id)}
                  >
                    <span className="sat-home-copy">
                      <strong>{t.name}</strong>
                      <small>
                        {space(t.wid)} · {t.members.length} 人{ready && ' · ' + owner.title}
                      </small>
                    </span>
                    <span className="sat-faces">
                      {t.members.slice(0, 4).map((sid) => (
                        <span key={sid}>
                          <AgentIcon agent={engine(byId.get(sid)?.provider ?? '')} />
                        </span>
                      ))}
                    </span>
                    <span
                      className="sat-home-progress"
                      data-status={t.attention ? 'waiting' : t.running ? 'running' : 'idle'}
                    >
                      <span>{status}</span>
                      {!!t.total && (
                        <small>
                          {t.done} / {t.total} 步
                        </small>
                      )}
                    </span>
                    <Glyph name="arrow" />
                  </Action>
                  {!!t.vacancies?.length && (
                    <SeatBar
                      team={t}
                      sessions={board.sessions}
                      workspaces={board.workspaces}
                      remote={remote}
                    />
                  )}
                  {ready && (
                    <IconAction
                      name="chat"
                      label={'回到主会话 · ' + owner.title}
                      onClick={() => open(t.leader)}
                    />
                  )}
                </div>
              )
            })}
          </>
          {workspace}
        </>
      )}
    </div>
  )
}
