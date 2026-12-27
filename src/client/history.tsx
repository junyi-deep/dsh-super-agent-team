import { useEffect, useRef, useState } from 'react'
import type { BridgeRemote } from '../shared/bridge-remote.ts'
import { names } from '../shared/schema.ts'
import {
  historyEngines,
  historyPage,
  type HistoryRequest,
  type HistoryResult,
  type HistoryRow,
} from '../shared/history.ts'
import { Action } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { agentModelLabel } from './kernels.ts'

type Props = { remote: BridgeRemote; open: (sid: string) => void }
type Page = Extract<HistoryResult, { kind: 'list' }>
type Preview = Extract<HistoryResult, { kind: 'preview' }>
type Filters = Extract<HistoryRequest, { action: 'list' }>
const all = '*'
const dates = [
  { id: all, label: '全部时间' },
  { id: '1', label: '今天' },
  { id: '7', label: '近 7 天' },
  { id: '30', label: '近 30 天' },
  { id: 'older', label: '30 天前' },
]
const kernels = [
  { id: all, label: '全部内核' },
  ...historyEngines.map((agent) => ({ id: agent, label: names[agent], provider: 'acp-' + agent })),
]
function stamp(time: number) {
  return new Date(time).toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric',
    ...(new Date(time).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
  })
}
function period(value: string) {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  const before = value === 'older'
  const time = now.setDate(now.getDate() + 1 - (before ? 30 : Number(value)))
  return { since: value === all || before ? undefined : time, before: before ? time : undefined }
}

// Keep the search, page and exact matching row when inspecting similar titles.
export function HistoryImport({ remote, open }: Props) {
  const [filters, change] = useState<Filters>({ action: 'list' })
  const [days, setDays] = useState(all)
  const [query, write] = useState('')
  const composing = useRef(false)
  const [list, setList] = useState<Page>()
  const [preview, show] = useState<Preview>()
  const [model, setModel] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<HistoryRequest['action']>('list')
  const [loading, toggle] = useState(true)
  const search = useRef<HTMLInputElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const selected = useRef<string>('')
  const task = useRef<AbortController>(undefined)
  const offset = filters.offset ?? 0
  const scope = new Map(list?.workspaces.map((w) => [w.id, w.label]))
  function update(values: Partial<Filters>) {
    task.current?.abort()
    setError('')
    setBusy('list')
    toggle(true)
    change((last) => ({ ...last, offset: 0, refresh: false, ...values }))
  }

  async function load(request: HistoryRequest) {
    task.current?.abort()
    const controller = new AbortController()
    task.current = controller
    setError('')
    setBusy(request.action)
    toggle(true)
    try {
      const result = await remote.history(request, controller.signal)
      if (controller.signal.aborted) return
      if (!result.ok) throw new Error()
      const v = result.value
      switch (v.kind) {
        case 'list':
          if (!v.rows.length && v.total && request.action === 'list' && request.offset) {
            update({ offset: 0 })
            return
          }
          setList(v)
          break
        case 'preview':
          show(v)
          setModel(v.models[0] ?? '')
          break
        case 'opened':
          show(undefined)
          update({})
          open(v.sid)
          break
        case 'error':
          setError(v.note)
      }
    } catch {
      if (!controller.signal.aborted) setError('未能连接 DSH，请刷新后重试')
    } finally {
      if (!controller.signal.aborted) toggle(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void load(filters), filters.query && !filters.refresh ? 150 : 0)
    return () => {
      clearTimeout(timer)
      task.current?.abort()
    }
  }, [filters, remote])

  useEffect(() => {
    if (preview) {
      heading.current?.focus()
      return
    }
    if (selected.current) {
      const target = rows.current?.querySelector<HTMLButtonElement>(
        '[data-history="' + selected.current + '"]',
      )
      target?.focus()
      selected.current = ''
    }
  }, [preview])

  function inspect(row: HistoryRow) {
    selected.current = row.id
    void load({ action: 'preview', id: row.id, workspace: row.workspace })
  }
  function back() {
    if (loading) return
    setError('')
    show(undefined)
  }
  function filter(value: string) {
    write(value)
    if (!composing.current) update({ query: value })
  }
  const shortcuts = (e: React.KeyboardEvent) => {
    if (loading || e.nativeEvent.isComposing || composing.current) return
    const choices = Array.from(rows.current?.querySelectorAll('button[data-history]') ?? [])
    const index = choices.indexOf(e.target as HTMLButtonElement)
    if (e.key === 'Enter' && index === -1 && list?.rows[0]) inspect(list.rows[0])
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = index + (e.key === 'ArrowDown' ? 1 : -1)
      if (next < 0) search.current?.focus()
      else (choices[next] as HTMLButtonElement | undefined)?.focus()
    }
  }
  if (preview) {
    const { row, models, snapshot, revision } = preview
    const known = !!row.sid
    const source = names[row.agent]
    return (
      <section
        className="sat-import"
        onKeyDown={(e) => {
          if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !e.currentTarget.querySelector('[aria-expanded="true"]')
          )
            back()
        }}
      >
        <div className="sat-import-bar">
          <IconAction label="返回历史搜索结果" name="back" onClick={back} disabled={loading} />
          <AgentIcon agent={row.agent} />
          <h3 ref={heading} tabIndex={-1}>
            {row.title}
          </h3>
        </div>
        <p className="sat-import-meta">
          {source} · {scope.get(row.workspace)} · {new Date(row.updated).toLocaleString('zh-CN')}
          <br />
          来源 ID　{snapshot.nativeId}
        </p>
        <div className="sat-import-next">
          {known ? (
            <p>
              {row.archived
                ? '对应的 DSH 会话已归档，请先在侧栏恢复。'
                : '已有关联的 DSH 会话，直接回到原对话。'}
            </p>
          ) : (
            <>
              <p>
                {preview.native
                  ? '续接原会话将在首次发送时恢复原生上下文。只想带走下方消息，可选择复制摘录。'
                  : '复制下方 ' +
                    snapshot.messages.length +
                    ' 条可见消息到新会话。首次发送时提供给所选模型，原会话保持不变。'}
              </p>
              {!models.length && <p>当前内核没有可用模型，请在「内核设置」中检查连接。</p>}
            </>
          )}
          <div className="sat-import-bar">
            {!known && models.length > 0 && (
              <Choice
                label="选择续聊模型"
                items={models.map((m) => ({ id: m, label: agentModelLabel('acp-' + row.agent, m) ?? m }))}
                value={model}
                onChange={setModel}
                disabled={loading}
              />
            )}
            <Action
              className={preview.native && !known ? undefined : 'main'}
              type="button"
              title={known ? '打开已关联的 DSH 会话' : '仅导入下方预览，等待下一条消息'}
              disabled={loading || row.archived || (!known && !model)}
              onClick={() =>
                void load({
                  action: 'import',
                  id: row.id,
                  workspace: row.workspace,
                  revision,
                  model: known ? 'existing' : model,
                })
              }
            >
              <Glyph name={loading ? 'running' : 'arrow'} />
              {loading && busy === 'import'
                ? '正在打开…'
                : known
                  ? '打开会话'
                  : preview.native
                    ? '复制摘录'
                    : '导入并打开'}
            </Action>
            {preview.native && !known && (
              <Action
                className="main"
                type="button"
                title="绑定此原生会话，首次发送时恢复原上下文"
                disabled={loading || !model || row.archived}
                onClick={() =>
                  void load({ action: 'resume', id: row.id, workspace: row.workspace, revision, model })
                }
              >
                <Glyph name={loading && busy === 'resume' ? 'running' : 'history'} />
                续接原会话
              </Action>
            )}
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="sat-import-log">
          {snapshot.messages.map((m, i) => (
            <div key={i}>
              <strong>
                {m.role === 'user' ? <Glyph name="user" /> : <AgentIcon agent={row.agent} />}
                {m.role === 'user' ? '你' : source}
              </strong>
              <p dir="auto">{m.text}</p>
            </div>
          ))}
        </div>
      </section>
    )
  }
  return (
    <section className="sat-import" aria-label="本机历史">
      <div className="sat-import-bar">
        <div className="sab-home-search">
          <Glyph name="search" />
          <input
            ref={search}
            aria-label="搜索本机历史"
            maxLength={160}
            value={query}
            placeholder="搜索标题、可见消息或会话 ID"
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={(e) => {
              composing.current = false
              filter(e.currentTarget.value)
            }}
            onChange={(e) => filter(e.target.value)}
            onKeyDown={shortcuts}
          />
          {query && (
            <IconAction
              label="清除搜索"
              name="close"
              onClick={() => {
                filter('')
                search.current?.focus()
              }}
            />
          )}
        </div>
        <IconAction
          label="重新扫描本机历史"
          name={loading ? 'running' : 'refresh'}
          disabled={loading}
          onClick={() => update({ refresh: true })}
        />
      </div>
      <div className="sat-import-filters">
        <Choice
          label="筛选内核"
          value={filters.agent ?? all}
          items={kernels}
          onChange={(id) => update({ agent: historyEngines.find((a) => a === id) })}
        />
        <Choice
          label="筛选工作区"
          value={filters.workspace ?? all}
          items={[{ id: all, label: '全部工作区' }, ...(list?.workspaces ?? [])]}
          onChange={(id) => update({ workspace: id === all ? undefined : id })}
        />
        <Choice
          label="筛选更新时间"
          value={days}
          items={dates}
          onChange={(id) => {
            setDays(id)
            update(period(id))
          }}
        />
      </div>
      <div className="sat-import-bar sat-import-meta">
        <span role="status">
          {loading
            ? busy === 'preview'
              ? '正在读取预览…'
              : '正在查找本机历史…'
            : list?.total
              ? '找到 ' + list.total + ' 条 · 选择会话预览'
              : '只显示已添加工作区的本机历史'}
        </span>
        {!!list && list.total > historyPage && (
          <>
            <IconAction
              label="上一页"
              name="back"
              disabled={loading || offset === 0}
              onClick={() => update({ offset: offset - historyPage })}
            />
            <span>
              {1 + offset / historyPage} / {Math.ceil(list.total / historyPage)}
            </span>
            <IconAction
              label="下一页"
              name="arrow"
              disabled={loading || offset + historyPage >= list.total}
              onClick={() => update({ offset: offset + historyPage })}
            />
          </>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {list?.warning && <p className="sat-import-meta">{list.warning}</p>}
      {!loading && list && !list.total && !!list.workspaces.length && (
        <p className="sat-import-empty">
          {query || filters.workspace || filters.agent || days !== all
            ? '没有匹配的会话，请调整搜索或筛选条件。'
            : '尚未发现 Claude Code、Codex、Pi 或 OpenCode 的可见历史。'}
        </p>
      )}
      <div ref={rows} aria-busy={loading} onKeyDown={shortcuts}>
        {list?.rows.map((row) => (
          <Action
            key={row.id}
            type="button"
            data-history={row.id}
            className="sat-row-content"
            title={'预览 ' + names[row.agent] + ' · ' + row.title}
            aria-label={names[row.agent] + ' · ' + row.title + ' · ' + scope.get(row.workspace)}
            aria-disabled={loading}
            onClick={() => {
              if (!loading) inspect(row)
            }}
          >
            <AgentIcon agent={row.agent} />
            <span className="sat-home-copy">
              <strong>{row.title}</strong>
              <small>
                {names[row.agent]} · {scope.get(row.workspace)} · {row.excerpt}
              </small>
            </span>
            <span className="sat-import-stamp">
              {stamp(row.updated)}
              {row.sid && <small>{row.archived ? '已归档' : '已关联'}</small>}
            </span>
          </Action>
        ))}
      </div>
    </section>
  )
}
