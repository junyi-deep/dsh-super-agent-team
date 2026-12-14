import { roundTasks } from './layout.ts'
import { Canvas } from './canvas.tsx'
import type { ModelCatalogSelection } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { Health } from './kernels.ts'
import { Choice } from './choice.tsx'
import type { TeamRemote } from '../shared/remote.ts'
import { useEffect, useState, useRef } from 'react'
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
import { Glyph } from './glyph.tsx'
import { needsPlan, status, participant } from './presentation.ts'
import { AgentIcon } from './icons.tsx'
import { Editor, LimitsForm, roleNames, modeNames, reviewNames, type Modal, type Run } from './forms.tsx'

type Reply<T> = { ok: true; value: T } | { ok: false; error?: { message: string } }
export type Adapter = {
  health: (request: { recheck: boolean }) => Promise<Reply<{ providers: Health[] }>>
  selectBlankSessionModel: (id: string, target: ModelCatalogSelection) => Promise<Reply<void>>
  recoverySnapshot: (
    id: string,
    wait: boolean,
  ) => Promise<Reply<{ kind: string; acpSessionId: string | null }>>
  agentSessionSnapshot: (
    id: string,
  ) => Promise<Reply<{ nativeCommands?: { commands: { name: string; description: string }[] } }>>
}
export type Props = {
  start: (team?: string) => boolean
  adapter: () => Adapter | undefined
  sid: string
  remote: TeamRemote
  open: (sid: string) => void
}
type Flyout = '任务' | '成员' | '消息' | '审批' | '设置' | '执行会话' | '任务详情' | ''
const picked = new Map<string, string>()
function Children({
  team,
  query,
  open,
  rowsById,
}: {
  rowsById: (id: string) => Row | undefined
  team: Team
  query: Run
  open: Props['open']
}) {
  const [rows, setRows] = useState<Record<string, Child[]>>({})
  const [counter, reload] = useState(0)
  const [reading, setReading] = useState(true)
  const ids = team.members.map((m) => m.sid).join(',')
  useEffect(() => {
    let live = true
    setReading(true)
    void (async () => {
      for (const m of team.members) {
        if (!live) break
        const result = await query({ action: 'children', sid: m.sid })
        if (live && result?.children) setRows((x) => ({ ...x, [m.sid]: result.children! }))
      }
      if (live) setReading(false)
    })()
    return () => {
      live = false
    }
  }, [ids, counter])
  return (
    <>
      <div className="sat-line">
        <h3>原生子代理</h3>
        <button disabled={reading} onClick={() => reload(counter + 1)}>
          {reading ? '读取中…' : '刷新目录'}
        </button>
      </div>
      {team.members.map((m) => (
        <div key={m.sid} className="sat-child">
          <button className="link" onClick={() => open(m.sid)}>
            <AgentIcon agent={engine(m.provider)} /> {rowsById(m.sid)?.title || m.role} · 父会话
          </button>
          {rows[m.sid]?.length === 0 && <small>暂无子代理记录</small>}
          {rows[m.sid]?.map((r) => (
            <div key={r.parent + r.id} style={{ paddingInlineStart: Math.min(8, r.depth) * 16 }}>
              {r.mode === 'one-shot' || r.mode === 'continuable' ? (
                <button className="link" onClick={() => open(r.id)}>
                  {r.label}
                </button>
              ) : (
                r.label
              )}{' '}
              <small>
                {r.mode === 'one-shot'
                  ? '单次 · 只读'
                  : r.mode === 'continuable'
                    ? '可续聊'
                    : r.mode === 'external'
                      ? '外部'
                      : '诊断'}{' '}
                · {r.activity === 'inactive' ? '未运行' : r.activity === 'running' ? '运行中' : r.activity}
              </small>
            </div>
          ))}
        </div>
      ))}
    </>
  )
}
function Binding({ adapter, row }: { adapter: Props['adapter']; row: Row }) {
  const [detail, set] = useState<string>()
  const [reading, setReading] = useState(false)
  async function inspect() {
    if (detail) {
      set(undefined)
      return
    }
    if (!row.provider.startsWith('acp-')) {
      set('DSH · ' + row.id)
      return
    }
    try {
      setReading(true)
      const acp = adapter()
      if (!acp) throw Error()
      const [recovery, session] = await Promise.all([
        acp.recoverySnapshot(row.id, true),
        acp.agentSessionSnapshot(row.id).catch(() => undefined),
      ])
      const list = session?.ok ? session.value.nativeCommands?.commands : undefined
      set(
        [
          'DSH · ' + row.id,
          'ACP · ' + (recovery.ok ? recovery.value.acpSessionId || '未返回会话 ID' : '不可用'),
          recovery.ok ? recovery.value.kind : '',
          ...(list?.map((x) => '/' + x.name + '  ' + x.description) ?? [
            '当前未上报命令。请在原会话输入 / 查看可用指令。',
          ]),
        ].join('\n'),
      )
    } catch (e) {
      set('无法读取适配器，请打开原会话的 ACP 诊断。' + String(e).slice(0, 100))
    } finally {
      setReading(false)
    }
  }
  return (
    <>
      <button disabled={reading} aria-expanded={!!detail} onClick={inspect}>
        {reading ? '正在读取…' : detail ? '收起' : '绑定与指令'}
      </button>
      {detail && <pre style={{ width: '100%' }}>{detail}</pre>}
    </>
  )
}
export function Panel({ sid, remote, open, adapter, start }: Props) {
  const [s, set] = useState<Snapshot>()
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const [selection, choose] = useState('')

  const [tab, page] = useState<Flyout>('')
  const [left, place] = useState(false)
  const [all, showAll] = useState(false)

  const trigger = useRef<HTMLElement | null>(null)
  function show(next: Flyout, side = false) {
    if (!tab) trigger.current = document.activeElement as HTMLElement
    place(side)
    page(next)
  }
  function dismiss() {
    page('')
    expand('')
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (tab && !modal)
      root.current?.querySelector<HTMLButtonElement>('.sat-fly .sat-close')?.focus({ preventScroll: true })
  }, [tab])

  const [modal, edit] = useState<Modal>()
  const [focus, expand] = useState('')
  const [target, address] = useState('')
  const seq = useRef(0)
  const sending = useRef(false)
  const root = useRef<HTMLDivElement>(null)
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
      const trigger = Array.from(panel.querySelectorAll('button')).filter((b) => b.textContent === label)[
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
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 2400)
    return () => {
      seq.current++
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
          plan: '计划已批准',
          limits: '限制已保存',
          message: '消息已发送',
          member: '成员已更新',
          pause: q.flag ? '已暂停派发' : '已恢复派发',
          remove: '已移除团队引用',
          assign: '分工已更新',
        }
        if (v.note.includes('未投递') || v.note.includes('待确认')) warn(v.note)
        else notify(v.note === '已更新' ? (messages[q.action] ?? v.note) : v.note)
      }
      await refresh()
      return v
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const wid = s?.sessions.find((r) => r.id === sid)?.wid ?? ''
  const teams = s?.data.teams.filter((t) => t.wid === wid || t.members.some((m) => m.wid === wid)) ?? []
  const latest = teams.filter((t) => t.chatAt && t.leader === sid).sort((a, b) => b.chatAt! - a.chatAt!)[0]
  const t =
    teams.find((t) => t.id === selection) ??
    latest ??
    teams.find((t) => t.id === picked.get(wid)) ??
    teams.find((t) => t.leader === sid) ??
    teams[0]
  useEffect(() => showAll(false), [t?.id, t?.chatAt])
  useEffect(() => {
    address('')
    compose('')
    link('')
    more('')
    expand('')
    edit(undefined)
    page('')
  }, [t?.id])
  if (!s)
    return (
      <div className="sat" role="status">
        {readError || '正在读取工作区…'}
        {readError && <button onClick={() => void refresh()}>重试</button>}
      </div>
    )
  const { data, sessions, workspaces } = s
  const row = (id: string) => sessions.find((r) => r.id === id)
  const dir = (id: string) => workspaces.find((w) => w.id === id)?.title ?? '不可用'
  const select = (id: string) => {
    choose(id)
    picked.set(wid, id)
    edit(undefined)
    page('')
    expand('')
  }
  const cmd = (q: Command) => run({ team: t?.id, ...q })
  const form = (type: Modal['type'], id?: string) => {
    warn('')
    const active = document.activeElement
    const label = active instanceof HTMLButtonElement ? (active.textContent ?? '') : ''
    const buttons = Array.from(root.current?.querySelectorAll('button') ?? []).filter(
      (x) => x.textContent === label,
    )
    restore.current = {
      label,
      index: Math.max(
        0,
        buttons.findIndex((x) => x === active),
      ),
      top: root.current?.scrollTop ?? 0,
    }
    edit({ type, id })
  }
  const members = t?.members ?? [],
    tasks = t?.tasks ?? []
  const member = (id: string) => members.find((m) => m.sid === id)
  const who = (id: string) => participant(id, members, row, dir)
  const approvals = sessions.filter((r) => r.pending && (r.wid === wid || !!member(r.id)))
  const decisions = tasks.filter(
    (a) =>
      (a.vacancy && a.phase === 'blocked') || needsPlan(a) || a.phase === 'review' || a.phase === 'unknown',
  )
  const count = decisions.length + approvals.length
  const recent = roundTasks(tasks, t?.chatAt ? t.chatAt - 5 : undefined)
  const visible = all ? tasks : recent
  const done = tasks.filter((a) => a.phase === 'done').length
  function session(r: Row) {
    const m = member(r.id),
      e = engine(r.provider),
      paused = data.paused.includes(r.id)
    return (
      <div className="sat-item" key={r.id}>
        <span className="sat-avatar">
          <AgentIcon agent={e} />
        </span>
        <div className="sat-grow">
          <button className="link" disabled={r.archived} onClick={() => open(r.id)}>
            {r.title}
          </button>{' '}
          {m && (m.role !== r.title || t?.leader === r.id) && (
            <b>
              {[m.role !== r.title && m.role, t?.leader === r.id && '主代理'].filter(Boolean).join(' · ')}
            </b>
          )}
          <small>
            {names[e]} · {r.model || '默认'} · {dir(r.wid)}
            {m ? ' · ' + roleNames[m.level] : ''} ·{' '}
            {r.archived
              ? '已归档'
              : r.pending
                ? '待审批'
                : r.running
                  ? '运行中'
                  : paused
                    ? '队列暂停'
                    : '空闲'}
          </small>
        </div>
        <button
          className="sat-options"
          aria-expanded={expandedMember === r.id}
          aria-label={'管理 ' + r.title}
          onClick={() => more(expandedMember === r.id ? '' : r.id)}
        >
          管理
          <Glyph name="down" />
        </button>
        {expandedMember === r.id && (
          <div className="sat-actions">
            {m && (
              <>
                <button onClick={() => cmd({ action: 'queue', sid: r.id, flag: !paused })}>
                  {paused ? '恢复' : '暂停'}队列
                </button>
                <button onClick={() => form('member', r.id)}>编辑</button>
                <button onClick={() => form('remove', r.id)}>移除</button>
              </>
            )}
            {!r.archived && <Binding adapter={adapter} row={r} />}
            {!r.archived && <button onClick={() => form('handoff', r.id)}>交接</button>}
          </div>
        )}
      </div>
    )
  }
  function task(a: Task) {
    const action = (action: Command['action']) => cmd({ action, task: a.id })
    const ready = ['ready', 'blocked'].includes(a.phase)
    const vacancy = ready && a.vacancy
    return (
      <section className="sat-task" key={a.id} data-phase={needsPlan(a) ? 'plan' : a.phase}>
        <div className="sat-line">
          <span className="sat-state">{status(a)}</span>
          <button
            className="link sat-grow sat-title"
            aria-expanded={a.id === focus}
            onClick={() => (tab === '任务详情' ? dismiss() : expand(a.id === focus ? '' : a.id))}
          >
            <span>{a.title}</span>
            <Glyph name="down" />
          </button>
          <button
            className="link sat-assignee"
            title={who(a.sid)}
            disabled={!row(a.sid)}
            onClick={() => open(a.sid)}
          >
            <AgentIcon agent={engine(row(a.sid)?.provider ?? '')} />
            <span>{a.vacancy?.role ?? who(a.sid)}</span>
          </button>
          <div className="sat-decide">
            {!vacancy && needsPlan(a) && (
              <button disabled={busy} onClick={() => action('approve')}>
                批准
              </button>
            )}
            {a.phase === 'review' && (
              <>
                <button onClick={() => form('reject', a.id)}>退回</button>
                <button className="main" disabled={busy} onClick={() => action('approve')}>
                  通过
                </button>
              </>
            )}
            {['failed', 'unknown', 'cancelled'].includes(a.phase) && (
              <button onClick={() => form('retry', a.id)}>重试</button>
            )}
          </div>
        </div>
        {vacancy && (
          <div className="sat-vacancy">
            <strong>缺少「{vacancy.role}」会话</strong>
            <p>建议使用 {names[vacancy.engine]}。只阻塞本任务及其后续依赖。</p>
            <div className="sat-line">
              <button className="main" onClick={() => form('spawn', a.id)}>
                创建并分配
              </button>
              <button onClick={() => form('member', a.id)}>引用已有会话</button>
              <button onClick={() => form('assign', a.id)}>改派给成员</button>
            </div>
          </div>
        )}
        {a.phase === 'waiting' && <button onClick={() => open(a.sid)}>前往原生审批</button>}
        {(focus === a.id || tab === '任务详情') && (
          <div className="sat-details">
            <small>
              {reviewNames[a.review]} · 优先级 {a.priority} · 尝试 {a.attempt} 次 · 写入{' '}
              {a.files.join('，') || '未声明'}
            </small>
            {!!a.deps.length && (
              <p>依赖 {a.deps.map((id) => tasks.find((x) => x.id === id)?.title).join('、')}</p>
            )}
            {a.description && <p>{a.description}</p>}
            <p>{a.note}</p>
            {a.result && <pre>{a.result}</pre>}
            {a.proof && (
              <details>
                <summary>工具输出摘录</summary>
                <pre>{a.proof}</pre>
              </details>
            )}
            <div className="sat-line">
              {!vacancy && (ready || a.phase === 'failed') && (
                <button onClick={() => form('assign', a.id)}>修改分工与依赖</button>
              )}
              {ready && (
                <button
                  disabled={a.priority >= 999}
                  onClick={() => cmd({ action: 'priority', priority: a.priority + 1, task: a.id })}
                >
                  提高优先级
                </button>
              )}
              {!['done', 'failed', 'cancelled'].includes(a.phase) && (
                <button onClick={() => action('interrupt')}>
                  {a.phase === 'running' ? '中断' : '取消任务'}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    )
  }
  const current = tasks.find((a) => a.id === focus)
  const person = current && row(current.sid)
  const begin = () => {
    if (t?.leader === sid && (t.paused || t.mode === 'manual')) {
      show('设置')
      warn('请恢复派发并选择协作或自主模式。')
      return
    }
    if (!start(t?.leader === sid ? t?.name : undefined))
      warn('请保留当前草稿，在要求前加上「编排：」再发送。')
    else {
      dismiss()
      notify('在下方原生对话输入目标，发送后自动拆分')
    }
  }
  const waitingPlan =
    !!t && data.jobs.some((j) => j.tid === t.id && j.plan && ['queued', 'sent'].includes(j.phase))
  const tools: Flyout[] = ['成员', '消息', '审批', '设置']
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
            <span>
              {busy
                ? '正在处理…'
                : notice && (
                    <>
                      <Glyph name="check" />
                      {notice}
                    </>
                  )}
            </span>
          )}
        </div>
        <header className="sat-line">
          <div className="sat-grow">
            <small className="sat-path">
              <Glyph name="folder" />
              {dir(wid)}
              {t
                ? ' · ' +
                  modeNames[t.mode] +
                  ' · ' +
                  done +
                  '/' +
                  tasks.length +
                  (t.paused ? ' · 已暂停' : '')
                : ' / 工作区编排'}
            </small>
            {t ? (
              <Choice
                label="选择团队"
                disabled={!!modal || busy}
                value={t.id}
                onChange={select}
                items={teams.map((x) => ({
                  id: x.id,
                  label: x.name + (x.wid !== wid ? ' · 来自 ' + dir(x.wid) : ''),
                }))}
              />
            ) : (
              <h2>会话协作</h2>
            )}
          </div>
          {!modal && (
            <div className="sat-tools">
              {t &&
                tools.map((label) => (
                  <button
                    key={label}
                    aria-label={label}
                    title={label}
                    aria-expanded={label === tab}
                    onClick={() => (label === tab ? dismiss() : show(label))}
                  >
                    <Glyph name={label as '成员' | '消息' | '审批' | '设置'} />
                    <span>{label}</span>
                    {label === '审批' && count > 0 && <b>{count}</b>}
                  </button>
                ))}
              <button
                className="main"
                title={t && t.leader !== sid ? '当前会话将作为主代理' : '在原生对话提出要求'}
                disabled={!wid || busy}
                onClick={begin}
              >
                <Glyph name="chat" />
                {t && t.leader !== sid ? '发起新编排' : '对话编排'}
              </button>
            </div>
          )}
        </header>
        {readError && (
          <div className="sat-error" role="alert" tabIndex={-1}>
            {readError}
            <button onClick={() => void refresh()}>重试</button>
          </div>
        )}
        {error && (
          <div className="sat-error" role="alert" tabIndex={-1}>
            {error}
            <button onClick={() => warn('')}>关闭</button>
          </div>
        )}
        {!wid && <p>请从工作区的主会话打开编排。</p>}
        {modal ? (
          <Editor
            key={modal.type}
            {...{ modal, s, t, sid, wid, run, query, open, select, busy }}
            close={(saved) => {
              if (!saved) warn('')
              edit(undefined)
            }}
          />
        ) : !t ? (
          <div className="sat-zero">
            <Glyph name="关系" />
            <h3>想让团队一起完成什么？</h3>
            <p>在下方发送「编排：前后端一起完成登录联调，再独立验收」。</p>
            <button className="main" onClick={begin}>
              从对话开始
            </button>
            <button onClick={() => form('team')}>手动建队</button>
          </div>
        ) : (
          <div
            key={t.id}
            className="sat-team"
            onClick={(e) => {
              if (tab && !(e.target as Element).closest('button,aside')) dismiss()
            }}
          >
            <Canvas
              key={String(all) + t.chatAt}
              team={{ ...t, tasks: visible }}
              row={row}
              dir={dir}
              who={who}
              active={tab === '任务详情' || tab === '执行会话' ? focus : ''}
              toggle={
                recent.length === tasks.length ? undefined : (
                  <button
                    title={all ? '聚焦最新一轮和未结束任务' : '展开所有历史任务'}
                    onClick={() => showAll(!all)}
                  >
                    {all ? '聚焦本轮' : '全部 ' + tasks.length + ' 项'}
                  </button>
                )
              }
              inspect={(a, person, side) => {
                expand(a.id)
                show(person ? '执行会话' : '任务详情', side)
              }}
              empty={
                <div className="sat-zero">
                  <Glyph name="关系" />
                  <h3>{waitingPlan ? '正在规划…' : '从对话生成任务图'}</h3>
                  <p>{t.goal || '描述目标，AI 会匹配执行者和前置任务。'}</p>
                  <button onClick={begin}>输入要求</button>
                  {t.goal && t.leader && t.mode !== 'manual' && (
                    <button
                      disabled={busy || waitingPlan || t.paused}
                      onClick={() => cmd({ action: 'propose' })}
                    >
                      按团队目标规划
                    </button>
                  )}
                </div>
              }
            />
            {tab && (
              <aside
                className={'sat-fly sat-page' + (left ? ' sat-left' : '')}
                key={tab}
                role="dialog"
                aria-label={tab}
              >
                <div className="sat-fly-head">
                  <strong>{tab}</strong>
                  <button className="sat-close" aria-label="关闭面板" onClick={dismiss}>
                    <Glyph name="close" />
                  </button>
                </div>
                {tab === '任务详情' && current && (
                  <>
                    {task(current)}
                    {person && (
                      <button
                        onClick={() => {
                          link(current.id)
                          address(current.sid)
                          show('消息')
                        }}
                      >
                        追加要求并唤醒
                      </button>
                    )}
                    {person && <button onClick={() => show('执行会话', left)}>成员与子代理</button>}
                    <button
                      onClick={() => {
                        link(current.id)
                        address('')
                        show('消息')
                      }}
                    >
                      关联消息
                    </button>
                  </>
                )}
                {tab === '执行会话' && person && (
                  <>
                    {session(person)}
                    <Children
                      key={person.id}
                      rowsById={row}
                      team={{ ...t, members: t.members.filter((m) => m.sid === person.id) }}
                      query={query}
                      open={open}
                    />
                    <h3>负责的任务</h3>
                    {tasks
                      .filter((a) => a.sid === person.id)
                      .map((a) => (
                        <button
                          key={a.id}
                          className="link"
                          onClick={() => {
                            expand(a.id)
                            show('任务详情', left)
                          }}
                        >
                          {a.title} · {status(a)}
                        </button>
                      ))}
                  </>
                )}
                {tab === '任务' && (
                  <>
                    <div className="sat-line sat-toolbar">
                      <div className="sat-grow sat-progress">
                        <strong>
                          已完成 {done} / {tasks.length}
                        </strong>
                        {!!tasks.length && (
                          <progress aria-label="任务完成进度" value={done} max={tasks.length} />
                        )}
                      </div>
                      {t.leader && t.mode !== 'manual' && (
                        <button disabled={busy || t.paused} onClick={() => cmd({ action: 'propose' })}>
                          请主代理规划
                        </button>
                      )}
                      {tasks.some(needsPlan) && (
                        <button onClick={() => cmd({ action: 'plan', revision: data.revision })}>
                          批准当前计划
                        </button>
                      )}
                      {!!tasks.length && <button onClick={() => form('wait')}>等待通知</button>}
                      <button
                        className="main"
                        disabled={!members.some((m) => m.level === 'work' || m.level === 'manage')}
                        onClick={() => form('task')}
                      >
                        <Glyph name="plus" />
                        添加任务
                      </button>
                    </div>
                    {!tasks.length && (
                      <div className="sat-empty">
                        <h3>{members.length ? '准备分工' : '先选择协作会话'}</h3>
                        <p>为每项任务指定执行者与验收方式。没有前置依赖的成员可以并行工作。</p>
                        <button onClick={() => page('成员')}>管理成员</button>
                      </div>
                    )}
                    {[...tasks].sort((a, b) => b.priority - a.priority || a.created - b.created).map(task)}
                    {t.waits.map((w) => (
                      <p key={w.sid}>
                        {who(w.sid)} 正在等待 {w.ids.length} 项任务，截止 {new Date(w.until).toLocaleString()}
                      </p>
                    ))}
                  </>
                )}
                {tab === '成员' && (
                  <>
                    <div className="sat-line">
                      <strong className="sat-grow">参与会话</strong>
                      <button onClick={() => form('member')}>引用会话</button>
                      <button className="main" onClick={() => form('spawn')}>
                        <Glyph name="plus" />
                        新建成员
                      </button>
                    </div>
                    {members.map((m) => {
                      const r = row(m.sid)
                      return r ? (
                        session(r)
                      ) : (
                        <div className="sat-item" key={m.sid}>
                          {m.role} · 不可用<button onClick={() => form('remove', m.sid)}>移除</button>
                        </div>
                      )
                    })}
                    <h3>本工作区其他会话</h3>
                    {sessions
                      .filter((r) => r.wid === wid && !r.child && !r.archived && !member(r.id))
                      .map(session)}
                  </>
                )}
                {tab === '消息' && (
                  <>
                    <form
                      className="sat-compose"
                      onSubmit={async (e) => {
                        e.preventDefault()
                        const f = e.currentTarget
                        const v = new FormData(f)
                        if (!draft.trim() || busy) return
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
                            task: String(v.get('task')) || undefined,
                          })
                        ) {
                          compose('')
                          link('')
                          address('')
                        }
                      }}
                    >
                      <textarea
                        name="body"
                        disabled={busy}
                        value={draft}
                        onChange={(e) => compose(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing)
                            e.currentTarget.form?.requestSubmit()
                        }}
                        rows={3}
                        maxLength={12000}
                        aria-label="消息"
                        placeholder="写给团队，或选择要唤醒的成员…"
                        required
                      />
                      <div className="sat-line">
                        <Choice
                          label="消息接收者"
                          disabled={busy}
                          value={target}
                          onChange={address}
                          items={[
                            { id: '', label: '仅留言' },
                            { id: '*', label: '@全员' },
                            ...members
                              .filter((m) => m.level !== 'read')
                              .map((m) => ({ id: m.sid, label: '@' + who(m.sid) })),
                          ]}
                        />
                        <Choice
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
                        <button disabled={busy || !draft.trim()} className="main" title="⌘ / Ctrl + Enter">
                          {target ? '发送并唤醒' : '发送'}
                        </button>
                      </div>
                    </form>
                    {!t.messages.length && (
                      <p className="sat-empty">暂无团队消息。选择成员后，发送会唤醒对方。</p>
                    )}
                    {[...t.messages].reverse().map((m) => (
                      <div key={m.id} className="sat-post">
                        <button className="link" disabled={!row(m.from)} onClick={() => open(m.from)}>
                          {who(m.from)}
                        </button>{' '}
                        {m.to && '→ ' + who(m.to)} · {new Date(m.at).toLocaleString()}{' '}
                        {m.task && (
                          <button
                            className="link"
                            onClick={() => {
                              expand(m.task)
                              showAll(true)
                              show('任务详情')
                            }}
                          >
                            {tasks.find((a) => a.id === m.task)?.title}
                          </button>
                        )}
                        <p>{m.text}</p>
                      </div>
                    ))}
                    {data.jobs
                      .filter((j) => j.tid === t.id && j.phase !== 'received')
                      .map((j) => (
                        <small key={j.id}>
                          {who(j.sid)} ·{' '}
                          {
                            {
                              queued: '排队',
                              unknown: '待核对',
                              cancelled: '取消',
                              sent: '已投递',
                              received: '已接收',
                            }[j.phase]
                          }{' '}
                          · {j.body.slice(0, 64)}
                        </small>
                      ))}
                  </>
                )}
                {tab === '审批' && (
                  <>
                    <p>{count ? '逐项检查分配或交付内容。' : '暂无待处理事项。'}</p>
                    {tasks.some(needsPlan) && (
                      <button
                        className="main"
                        disabled={busy}
                        onClick={() => cmd({ action: 'plan', revision: data.revision })}
                      >
                        批准当前计划
                      </button>
                    )}
                    {approvals.map((r) => (
                      <div key={r.id} className="sat-item">
                        {r.title} · {r.pending} 项待处理
                        <button onClick={() => open(r.id)}>前往原生审批</button>
                      </div>
                    ))}
                    {decisions.map(task)}
                  </>
                )}
                {tab === '设置' && (
                  <>
                    <div className="sat-line">
                      <button onClick={() => form('team')}>新建团队</button>
                      <button onClick={() => show('任务')}>全部任务与手动操作</button>
                      <button onClick={() => cmd({ action: 'pause', flag: !t.paused })}>
                        {t.paused ? '恢复派发' : '暂停派发'}
                      </button>
                      <button className="danger" onClick={() => form('stop')}>
                        停止团队
                      </button>
                    </div>

                    <p>{t.goal || '暂未设置团队目标'}</p>
                    <div className="sat-line">
                      <label>
                        执行模式
                        <Choice
                          label="执行模式"
                          value={t.mode}
                          disabled={busy}
                          onChange={(mode) => cmd({ action: 'mode', mode: mode as Team['mode'] })}
                          items={modes.map((id) => ({ id, label: modeNames[id] }))}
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
                              .map((m) => ({ id: m.sid, label: who(m.sid) })),
                          ]}
                        />
                      </label>
                      <button onClick={() => form('rename')}>编辑目标</button>
                      <button onClick={() => form('template')}>保存模板</button>
                    </div>
                    <p>自主模式允许管理成员直接派发。变更主代理会授予管理权限，原成员保留已有授权。</p>
                    {data.templates.map((x) => (
                      <div key={x.id} className="sat-line">
                        {x.name} · {x.roles.length} 个角色
                        <button onClick={() => form('forget', x.id)}>删除模板</button>
                      </div>
                    ))}
                    <h3>团队限制</h3>
                    <p>已报告 {t.used} token。0 表示不限，未上报的用量无法计入。</p>
                    <LimitsForm limits={t.limits} team={t.id} run={run} />
                    <h3>全局限制</h3>
                    <LimitsForm limits={data.limits} run={run} />
                    <hr />
                    <button className="danger" onClick={() => form('disband')}>
                      解散团队
                    </button>
                  </>
                )}
              </aside>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
