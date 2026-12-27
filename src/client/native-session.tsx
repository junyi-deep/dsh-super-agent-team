import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BridgeChild } from '../shared/bridge-children.ts'
import type { SessionResources, SessionView } from '../shared/bridge-session.ts'
import type { ThreadsResult } from '../shared/threads.ts'
import type { ThreadActions } from './threads.tsx'
import { AgentIcon } from './icons.tsx'
import { kernelName } from './kernels.ts'
import { engine } from '../shared/schema.ts'
import { Action, Disclosure } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'

const activity = {
  running: '运行中',
  waiting: '等待审批',
  cancelling: '正在停止',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
}
const toolState: Record<string, string> = {
  pending: '等待中',
  in_progress: '运行中',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
}
const mcpState: Record<string, string> = {
  connected: '已连接',
  ready: '已就绪',
  pending: '连接中',
  starting: '启动中',
  failed: '连接失败',
  disabled: '已停用',
  cancelled: '已取消',
  'needs-auth': '需要登录',
  authenticationRequired: '需要登录',
}
const turns = {
  idle: '空闲',
  running: '运行中',
  stopping: '等待停止确认',
  cancelled: '已停止',
  finished: '本轮已结束',
  unknown: '等待确认',
}
const followups = {
  none: '',
  injecting: '正在追加',
  injected: '已追加到本轮',
  promptRequired: '需要新一轮',
  unknown: '追加结果未知，请先核对记录',
}
const compactState = { running: '压缩中', completed: '已压缩', failed: '压缩失败' }
const stamp = (time: number) =>
  new Date(time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })

function ResourceList({ data }: { data: SessionResources }) {
  const rows = [
    ['技能', data.skills],
    ['MCP', data.mcp?.map((m) => m.name + ' · ' + (mcpState[m.status] ?? '状态未知'))],
    ['代理角色', data.agents],
    ['Hooks', data.hooks],
    ['已触发的 Hooks', data.observed],
  ] as const
  if (!rows.some(([, list]) => list !== undefined))
    return <p>当前连接还未报告资源。输入 / 可查看命令与技能。</p>
  return (
    <>
      {rows.map(
        ([label, list]) =>
          list && (
            <details key={label} open={label === 'MCP' && list.length > 0}>
              <Disclosure title={label}>
                {label} <small>{list.length}</small>
              </Disclosure>
              <div className="sab-tags">
                {list.map((name, i) => (
                  <span key={i}>{name}</span>
                ))}
              </div>
            </details>
          ),
      )}
      <small>仅显示内核报告的资源。输入 / 搜索并执行命令。</small>
    </>
  )
}

function ChildRows({
  items,
  sid,
  openChild,
  cancel,
  busy,
}: {
  items: BridgeChild[]
  sid: string
  openChild: ThreadActions['openChild']
  cancel: (id: string) => void
  busy: boolean
}) {
  const [expanded, setExpanded] = useState<string>()
  const tree = new Map(items.map((row) => [row.id, row]))
  const ordered: { row: BridgeChild; depth: number }[] = []
  const seen = new Set<string>()
  const visit = (row: BridgeChild, depth = 0) => {
    if (seen.has(row.id)) return
    seen.add(row.id)
    ordered.push({ row, depth })
    for (const next of items) if (next.parentId === row.id) visit(next, depth + 1)
  }
  for (const row of items) if (!row.parentId || !tree.has(row.parentId)) visit(row)
  for (const row of items) visit(row)
  if (!items.length) return <p>还没有收到原生子代理活动。</p>
  return (
    <>
      {ordered.map(({ row, depth }) => {
        const { id, state, sessionId } = row
        const visible = expanded === id
        const parent = row.parentId ? tree.get(row.parentId)?.sessionId : sid
        const status = activity[state]
        const title = row.title || row.task || '子代理'
        const icon =
          state === 'completed'
            ? 'check'
            : state === 'waiting'
              ? '审批'
              : state === 'running' || state === 'cancelling'
                ? 'running'
                : state === 'cancelled'
                  ? 'cancelled'
                  : 'failed'
        return (
          <article key={id} style={{ marginInlineStart: Math.min(depth, 5) * 12 }} data-state={state}>
            <div className="sab-child">
              <Action
                type="button"
                title={(visible ? '收起' : '查看') + '子代理消息与工具 · ' + title}
                aria-expanded={visible}
                onClick={() => setExpanded(visible ? undefined : id)}
              >
                <Glyph name={icon} />
                <b>{title}</b>
                <small>{status}</small>
                <Glyph name="down" />
              </Action>
              {row.canCancel && (
                <IconAction
                  name="cancelled"
                  label="请求内核停止此子代理"
                  disabled={busy || state === 'cancelling'}
                  onClick={() => cancel(id)}
                />
              )}
              {sessionId && parent && (
                <IconAction
                  name="jump"
                  label="在 DSH 打开原生子代理记录"
                  onClick={() => openChild(parent, sessionId)}
                />
              )}
            </div>
            {visible && (
              <div className="sab-events">
                {row.task && row.task !== row.messages[0]?.text && <p>{row.task}</p>}
                {row.messages.map((m, i) => (
                  <div key={i}>
                    <small>
                      {m.role === 'assistant' ? '子代理' : m.role === 'tool' ? '工具' : '指令'}{' '}
                      {m.status && toolState[m.status]}
                    </small>
                    <p dir="auto">{m.text}</p>
                  </div>
                ))}
                {state === 'waiting' && <small>在父会话的权限卡片中处理请求。</small>}
                <small>更新于 {stamp(row.updatedAt)}</small>
              </div>
            )}
          </article>
        )
      })}
    </>
  )
}

type Props = { sid: string; provider: string; locked: boolean; actions: ThreadActions }
export function NativeSession({ sid, provider, locked, actions }: Props) {
  const anchor = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [tab, select] = useState<'活动' | '资源' | '原生记录'>()
  const [data, setData] = useState<SessionView>()
  const [log, setLog] = useState<ThreadsResult>()
  const [error, setError] = useState('')
  const [notice, notify] = useState('')
  const [saving, setSaving] = useState(false)
  const [point, setPoint] = useState<number>()
  const [revision, reload] = useState(0)
  const epoch = useRef(0)
  const remote = actions.remote
  const visible = !!tab
  const runtime = data?.runtime
  const usage = runtime?.usage
  const selected = log?.turns?.find((r) => r.seq === point)
  const active =
    locked || !!data?.children.some((c) => ['running', 'cancelling', 'waiting'].includes(c.state))
  const scroll = useRef<HTMLDivElement>(null)
  const atTail = useRef(true)
  useLayoutEffect(() => {
    if (tab !== '原生记录') {
      atTail.current = true
      return
    }
    if (atTail.current && scroll.current && log) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [tab, log?.lines?.at(-1)?.seq, log?.turns?.at(-1)?.seq])
  function close(focus = true) {
    epoch.current++
    select(undefined)
    setPoint(undefined)
    setLog(undefined)
    setData(undefined)
    setError('')
    notify('')
    if (focus) anchor.current?.querySelector('button')?.focus()
  }
  useLayoutEffect(() => {
    if (!visible) return
    const position = () => {
      const card = panel.current,
        rect = anchor.current?.getBoundingClientRect()
      if (!card || !rect) return
      card.style.left = Math.max(8, Math.min(window.innerWidth - card.offsetWidth - 8, rect.left - 10)) + 'px'
      const top = rect.top > 240
      card.style.bottom = (top ? window.innerHeight - rect.top + 6 : 8) + 'px'
      card.style.maxHeight = Math.min(560, top ? rect.top - 16 : window.innerHeight - 16) + 'px'
    }
    const away = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !anchor.current?.contains(event.target)
      )
        close(false)
    }
    position()
    panel.current?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('resize', position)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('resize', position)
    }
  }, [visible])
  useEffect(() => {
    if (!tab || saving) return
    const guard = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      const signal = guard.signal
      try {
        if (!document.hidden) {
          if (tab === '原生记录') {
            const response = await remote.threads({ action: 'native', sid }, signal)
            if (signal.aborted) return
            if (!response.ok) throw Error()
            setLog(response.value)
            setError(response.value.ok ? '' : response.value.note || '无法读取原生记录')
          } else {
            const result = await remote.session({ action: 'read', sid, provider }, signal)
            if (signal.aborted) return
            if (!result.ok || !result.value) throw Error()
            setData(result.value)
            setError('')
          }
        }
      } catch {
        if (!signal.aborted) {
          setLog(undefined)
          setData(undefined)
          setError('未能同步当前会话，正在重连…')
        }
      }
      if (!signal.aborted) timer = setTimeout(read, tab === '原生记录' ? 4500 : active ? 800 : 3200)
    }
    void read()
    return () => {
      clearTimeout(timer)
      guard.abort()
    }
  }, [tab, remote, provider, sid, active, saving, revision])

  async function perform(kind: 'compact' | 'fork' | 'cancel', child?: string) {
    if (saving) return
    const id = epoch.current
    setSaving(true)
    notify('')
    try {
      if (kind === 'fork' && selected && !active) {
        const result = await remote.threads({ action: 'fork', sid, through: selected.seq })
        if (id !== epoch.current || !anchor.current) return
        if (result.ok && result.value.sid) {
          close(false)
          actions.open(result.value.sid)
        } else notify(result.ok ? result.value.note || '分支创建失败' : '未能确认创建结果，请检查侧边栏')
      } else if (kind === 'cancel' && child) {
        const result = await remote.session({ action: 'cancel', sid, provider, child })
        if (id !== epoch.current) return
        if (!result.ok || !result.value) throw Error()
        setData(result.value)
        if (!result.value.sent) notify('子代理已结束或未授权停止')
      } else if (kind === 'compact' && !active) {
        const ok = await actions.compact(provider)
        if (id === epoch.current && !ok) notify('未发送，请检查当前内核状态')
      }
    } catch {
      if (id === epoch.current) notify('结果未知，请先刷新确认，避免重复提交')
    } finally {
      setSaving(false)
    }
  }
  const label = kernelName(provider)
  const children = data?.children ?? []
  const pendingStop = children.some((c) => c.state === 'cancelling')
  return (
    <span className="sat-link-trigger" ref={anchor}>
      <IconAction
        name="stack"
        label="原生会话 · 子代理、上下文和分支"
        aria-expanded={visible}
        onClick={() => (visible ? close() : select('活动'))}
      />
      {tab &&
        createPortal(
          <section
            tabIndex={-1}
            ref={panel}
            role="dialog"
            aria-label="原生会话"
            className="sab sat-threads sab-session"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.stopPropagation()
                if (selected) setPoint(undefined)
                else close()
              }
            }}
          >
            <header>
              <AgentIcon agent={engine(provider)} />
              <strong>{label}</strong>
              <IconAction
                name="refresh"
                label="刷新原生会话状态"
                disabled={saving}
                onClick={() => {
                  notify('')
                  reload((n) => n + 1)
                }}
              />
              <IconAction name="close" label="关闭原生会话面板" onClick={() => close()} />
            </header>
            <nav aria-label="会话详情">
              {(['活动', '资源', '原生记录'] as const)
                .filter((t) => t !== '原生记录' || !['pi', 'opencode'].includes(engine(provider)))
                .map((name) => (
                  <Action
                    key={name}
                    type="button"
                    aria-pressed={name === tab}
                    onClick={() => {
                      select(name)
                      setPoint(undefined)
                      setError('')
                      notify('')
                    }}
                  >
                    {name}
                    {name === '活动' && children.length > 0 ? ' · ' + children.length : ''}
                  </Action>
                ))}
            </nav>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            {!notice && pendingStop && tab === '活动' && <p role="status">已请求停止，等待内核确认</p>}
            <div
              className="sab-scroll"
              key={tab}
              ref={scroll}
              onScroll={(e) => {
                const el = e.currentTarget
                atTail.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40
              }}
            >
              {!error && !(tab === '原生记录' ? log : data) && <p>正在同步…</p>}
              {tab === '活动' && data && (
                <>
                  {runtime && (
                    <div className="sab-runtime">
                      <div>
                        <b>{locked && runtime.turn === 'idle' ? '准备中' : turns[runtime.turn]}</b>
                        <small>
                          {followups[runtime.followup] ||
                            (runtime.steering ? '支持运行中追加' : '可在下一轮发送')}
                        </small>
                      </div>
                      {usage && usage.size > 0 && (
                        <>
                          <div>
                            上下文{' '}
                            <small>
                              {usage.used.toLocaleString()} / {usage.size.toLocaleString()}
                            </small>
                          </div>
                          <progress value={usage.used} max={usage.size} aria-label="上下文用量" />
                        </>
                      )}
                      {(runtime.compact || runtime.compaction) && (
                        <div>
                          <small>
                            {runtime.compaction ? compactState[runtime.compaction] : '由内核压缩当前上下文'}
                          </small>
                          {runtime.compact && (
                            <Action
                              type="button"
                              title="在本会话执行原生 /compact 命令"
                              disabled={saving || active || !!error || runtime.compaction === 'running'}
                              onClick={() => void perform('compact')}
                            >
                              <Glyph name="fold" />
                              压缩
                            </Action>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  <h3>
                    子代理 <small>{children.length}</small>
                  </h3>
                  <ChildRows
                    items={children}
                    sid={sid}
                    openChild={actions.openChild}
                    cancel={(key) => void perform('cancel', key)}
                    busy={saving || !!error}
                  />
                </>
              )}
              {tab === '资源' && data && <ResourceList data={data.resources} />}
              {tab === '原生记录' && log?.ok && (
                <>
                  <small>
                    {log.note ?? '同步原生可见消息'}
                    {log.earlier ? ' · 仅显示最近记录' : ''}
                  </small>
                  {log.lines?.map((line, i) => (
                    <div className="sab-entry" key={i}>
                      <small>
                        {line.role === 'user' ? '你' : label} · {stamp(line.time)}
                      </small>
                      <p dir="auto">{line.text}</p>
                    </div>
                  ))}
                  {!log.lines?.length && <p>暂无可读取的原生消息。</p>}
                  {!!log.turns?.length && (
                    <>
                      <h3>从回复创建分支</h3>
                      {log.turns.map((t) => (
                        <Action
                          key={t.seq}
                          type="button"
                          className="sab-turn"
                          title={t.latest ? '从最新回复派生原生分支' : '回到这轮回复并保留原对话'}
                          aria-pressed={t.seq === point}
                          disabled={saving || active || !!error}
                          onClick={() => setPoint(t.seq === point ? undefined : t.seq)}
                        >
                          <Glyph name={t.latest ? 'graph' : 'history'} />
                          <b>{t.text}</b>
                          <small>{t.latest ? '最新' : stamp(t.time)}</small>
                        </Action>
                      ))}
                    </>
                  )}
                </>
              )}
            </div>
            {selected && tab === '原生记录' && (
              <footer>
                <small>首次发送时创建原生分支，保留原对话。不会回滚文件。</small>
                <Action
                  className="main"
                  type="button"
                  disabled={active || saving || !!error}
                  onClick={() => void perform('fork')}
                >
                  {saving ? '创建中…' : selected.latest ? '创建分支' : '回到此轮'}
                </Action>
              </footer>
            )}
          </section>,
          document.body,
        )}
    </span>
  )
}
