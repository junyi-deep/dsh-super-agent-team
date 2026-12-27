import type { Context } from '@deepseek-ai/cordis'
import type { InputTriggerSource, ReferenceInsert } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createPortal } from 'react-dom'
import { useState, useLayoutEffect, useEffect, useRef } from 'react'
import { engine } from '../shared/schema.ts'
import type { BridgeRemote } from '../shared/bridge-remote.ts'
import type { ThreadRow, Line, ThreadsRequest } from '../shared/threads.ts'
import { AgentIcon } from './icons.tsx'
import { Action } from './action.tsx'
import { IconAction } from './glyph.tsx'
import { kernelName, modelChoices } from './kernels.ts'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextDataMap {
    'sat-delegation': { pending: true }
  }
}

type Chip = { label: string; target: string; sid: string; model?: string }
const source = 'sat-thread'
function chip(item: Chip): ReferenceInsert {
  return {
    source,
    ref: JSON.stringify(item),
    appearance: 'session',
    label: item.label,
    clipboardText: '@' + item.label,
  }
}
export function installThreads(ctx: Context, remote: BridgeRemote) {
  // While DSH is still admitting the request, render its one-use receipt
  // as a status. The accepted turn later carries ordinary readable text.
  ctx.inject(['uiConversation'], (scope) => {
    scope.effect(() =>
      scope.uiConversation.userText.register({
        id: 'sat-delegation',
        order: 9,
        match(text, from) {
          const re = /\[\[sat-delegate:[a-f0-9-]{36}\]\]/g
          re.lastIndex = from
          const hit = re.exec(text)
          if (hit)
            return { id: 'sat-delegation', start: hit.index, end: re.lastIndex, data: { pending: true } }
        },
      }),
    )
    scope.slots.inject('conversation.user.text.node', () =>
      scope.slots.register(
        { name: 'conversation.user.text.node', key: 'sat-delegation', priority: 100 },
        () => <span>模型委派</span>,
      ),
    )
  })
  ctx.inject(['inputTriggers', 'modelDirectories'], (scope) => {
    const sessions = scope.sessions as unknown as ISessions
    const triggers: InputTriggerSource = {
      name: source,
      trigger: '@',
      order: 50,
      showGroupTitle: false,
      async candidates({ sessionId }, { query, signal }) {
        if (signal.aborted || !sessions.binding(sessionId) || sessions.subagentAddress(sessionId)) return []
        const term = query.replace(/^(委派|模型|model):?/i, '').toLowerCase()
        const choices = modelChoices(
          scope.modelDirectories.directoryFor(sessionId).store.getSnapshot().groups,
        )
        const seen = new Set<string>()
        return choices
          .filter((c) => {
            if (!term && seen.has(c.provider)) return false
            seen.add(c.provider)
            return !term || [c.provider, c.model, c.label, c.caption].join(' ').toLowerCase().includes(term)
          })
          .slice(0, query ? 24 : 6)
          .map((c) => {
            const label = kernelName(c.provider) + ' · ' + c.caption
            return {
              name: label,
              section: '委派模型 · 发送后启动原生子代理',
              icon: () => <AgentIcon agent={engine(c.provider)} />,
              description: '只传本条纯文本，父会话等待结果',
              value: JSON.stringify({
                sid: sessionId,
                target: c.provider,
                model: c.model,
                label: '委派 ' + label,
              }),
            }
          })
      },
      onPick({ candidate, session }) {
        if (!candidate.value) return
        const selected: Chip = JSON.parse(candidate.value)
        if (session.sessionId !== selected.sid) return
        return { insert: chip(selected) }
      },
      codec: {
        clipboardText: (ref) => '@' + JSON.parse(ref).label,
        async serialize(ref, signal) {
          const { sid, target, model } = JSON.parse(ref) as Chip
          const reply = await remote.threads(
            model
              ? { action: 'delegate', sid, provider: target, model }
              : { action: 'reference', sid, target },
            signal,
          )
          if (!reply.ok || !reply.value.token)
            throw Error(reply.ok ? reply.value.note : '请重新选择会话或模型')
          return reply.value.token
        },
      },
      openReference({ sessionId }, { ref }) {
        const item = JSON.parse(ref) as Chip
        if (item.model || item.sid !== sessionId) return false
        scope.uiWorkspace.openSession(item.target as SessionId)
        return true
      },
    }
    scope.effect(() => scope.inputTriggers.registerSource(triggers))
  })
}
export type ThreadActions = {
  remote: BridgeRemote
  insert: (ref: ReferenceInsert) => boolean
  quote: (text: string) => boolean
  open: (id: string) => void
  openChild: (parent:string, child:string) => void
  compact: (provider:string) => Promise<boolean>
}
export type Route = { provider: string; model: string }
export function ThreadPicker({
  sid,
  blank,
  locked,
  actions,
  current,
  destination,
  reset,
}: {
  sid: string
  blank: boolean
  locked: boolean
  actions: ThreadActions
  current: Route
  destination?: Route
  reset: () => void
}) {
  const [mode, setMode] = useState<'find' | 'timeline' | 'branch'>()
  const [combined, setCombined] = useState(false)
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<ThreadRow[]>([])
  const [preview, setPreview] = useState<ThreadRow>()
  const [lines, setLines] = useState<Line[]>([])
  const [cut, setCut] = useState<number>()
  const [earlier, setEarlier] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const card = useRef<HTMLElement>(null)
  const version = useRef(0)
  const remote = actions.remote
  function close(focus = true) {
    version.current++
    setCombined(false)
    setMode(undefined)
    setPreview(undefined)
    setError('')
    setQuery('')
    setCut(undefined)
    reset()
    if (focus) anchor.current?.querySelector('button')?.focus()
  }
  useEffect(() => {
    if (destination) {
      setMode('branch')
      setPreview(undefined)
      setCut(undefined)
    }
  }, [destination])
  useLayoutEffect(() => {
    if (!mode) return
    const position = () => {
      const rect = anchor.current?.getBoundingClientRect(),
        el = card.current
      if (!el || !rect) return
      el.style.left = Math.max(8, Math.min(rect.left - 8, window.innerWidth - el.offsetWidth - 8)) + 'px'
      const bottom = window.innerHeight - rect.top + 6
      el.style.bottom = (rect.top > 270 ? bottom : 10) + 'px'
      el.style.maxHeight = (rect.top > 270 ? Math.min(500, rect.top - 16) : window.innerHeight - 20) + 'px'
    }
    const away = (e: PointerEvent) => {
      if (
        e.target instanceof Node &&
        !card.current?.contains(e.target) &&
        !anchor.current?.contains(e.target) &&
        !saving
      )
        close(false)
    }
    position()
    const el = card.current
    ;(el?.querySelector<HTMLElement>('input') ?? el?.querySelector<HTMLElement>('button'))?.focus()
    window.addEventListener('resize', position)
    document.addEventListener('pointerdown', away, true)
    return () => {
      window.removeEventListener('resize', position)
      document.removeEventListener('pointerdown', away, true)
    }
  }, [mode, preview, saving])
  useEffect(() => {
    const seq = ++version.current
    setError('')
    setLoading(false)
    if (!mode || mode === 'branch') return
    const ctrl = new AbortController()
    const request: ThreadsRequest = preview
      ? { action: 'preview', sid, target: preview.id, combined }
      : mode === 'find'
        ? { action: 'find', sid, query }
        : { action: 'timeline', sid }
    setLoading(true)
    if (preview) setLines([])
    else setRows([])
    const timer = setTimeout(
      () => {
        void remote
          .threads(request, ctrl.signal)
          .then((r) => {
            if (seq !== version.current) return
            if (!r.ok || !r.value.ok) {
              setError(r.ok ? r.value.note || '暂不可用' : '未能加载会话')
              return
            }
            if (preview) {
              setLines(r.value.lines ?? [])
              setEarlier(!!r.value.earlier)
            } else setRows(r.value.rows ?? [])
          })
          .catch(() => {
            if (version.current === seq) setError('连接已中断，请重试')
          })
          .finally(() => {
            if (version.current === seq) setLoading(false)
          })
      },
      mode === 'find' && query ? 150 : 0,
    )
    return () => {
      clearTimeout(timer)
      ctrl.abort()
      version.current++
    }
  }, [remote, mode, preview, query, sid, combined])
  async function more() {
    if (!preview || !lines.length || loading) return
    const seq = version.current
    setLoading(true)
    try {
      const r = await remote.threads({
        action: 'preview',
        sid,
        target: preview.id,
        combined,
        before: lines[0]?.seq,
      })
      if (seq !== version.current) return
      if (!r.ok || !r.value.ok) throw Error()
      setLines([...(r.value.lines ?? []), ...lines])
      setEarlier(!!r.value.earlier)
    } catch {
      if (seq === version.current) setError('无法加载更早的消息')
    } finally {
      if (seq === version.current) setLoading(false)
    }
  }
  const to = destination ?? current
  async function branch() {
    if (saving || locked) return
    setSaving(true)
    setError('')
    const seq = version.current
    try {
      const r = await remote.threads({ action: 'branch', sid, ...to, through: cut })
      if (seq !== version.current || !anchor.current) return
      if (!r.ok || !r.value.sid) {
        setError(r.ok ? r.value.note || '创建失败' : '无法创建，请检查连接')
        return
      }
      close(false)
      actions.open(r.value.sid)
    } catch {
      setError('交接未完成，请在时间线检查是否已创建')
    } finally {
      setSaving(false)
    }
  }
  function insert(row: ThreadRow) {
    if (actions.insert(chip({ sid, target: row.id, label: row.title }))) close(false)
    else setError('草稿暂不可编辑，请稍后重试')
  }
  const title =
    mode === 'branch'
      ? destination
        ? '跨内核接续'
        : '从此处派生会话'
      : mode === 'timeline'
        ? '会话时间线'
        : '引用会话'
  return (
    <span ref={anchor} className="sat-link-trigger">
      <IconAction
        name="link"
        label="引用会话与查看时间线"
        aria-expanded={!!mode}
        onClick={() => (mode ? close() : setMode('find'))}
      />
      {mode &&
        createPortal(
          <section
            className="sab sat-threads"
            role="dialog"
            aria-label={title}
            ref={card}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing && !saving) {
                e.stopPropagation()
                if (preview) setPreview(undefined)
                else close()
              }
            }}
          >
            <header>
              {preview && (
                <IconAction label="返回会话列表" name="back" onClick={() => setPreview(undefined)} />
              )}
              <strong>
                {preview && combined ? '连续阅读 · ' + preview.title : (preview?.title ?? title)}
              </strong>
              {!preview && mode !== 'branch' && (
                <IconAction
                  name={mode === 'find' ? 'history' : 'link'}
                  label={mode === 'find' ? '查看会话时间线' : '引用其他会话'}
                  onClick={() => {
                    setRows([])
                    setMode(mode === 'find' ? 'timeline' : 'find')
                  }}
                />
              )}
              <IconAction label="关闭会话面板" name="close" disabled={saving} onClick={() => close()} />
            </header>
            {mode === 'branch' ? (
              <>
                <p>
                  <AgentIcon agent={engine(to.provider)} /> {kernelName(to.provider)} · {to.model}
                </p>
                <p>
                  {cut ? '仅接续选中消息及之前的内容。' : '在当前工作区新建关联会话。'}
                  首次发送会附上可见对话摘录，原会话、草稿和权限保持独立。
                </p>
                <footer>
                  <Action disabled={saving} onClick={() => close()}>
                    取消
                  </Action>
                  <Action className="main" disabled={locked || saving} onClick={() => void branch()}>
                    {saving ? '正在接续…' : '确认接续'}
                  </Action>
                </footer>
              </>
            ) : (
              <>
                {!preview && mode === 'find' && (
                  <input
                    value={query}
                    maxLength={240}
                    aria-label="搜索可引用的会话"
                    placeholder="会话、工作区、内核或 ID"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                )}
                <div key={preview?.id ?? mode} className="sat-thread-body" aria-busy={loading}>
                  {!preview &&
                    rows.map((row) => {
                      const from = rows.find((r) => r.id === row.link?.from)
                      return (
                        <div key={row.id} className="sat-thread-row">
                          <Action
                            title={'预览 · ' + row.title}
                            onClick={() => {
                              setCombined(false)
                              setPreview(row)
                            }}
                          >
                            <AgentIcon agent={engine(row.provider)} />
                            <span>
                              <b>
                                {row.title}
                                {sid === row.id ? ' · 当前' : ''}
                              </b>
                              <small>
                                {from ? '接续自 ' + from.title + ' · #' + row.link?.through : row.workspace}{' '}
                                · {kernelName(row.provider)} · {row.model} · {row.id.slice(-6)}
                              </small>
                            </span>
                          </Action>
                          {row.id !== sid && (
                            <>
                              <IconAction
                                name="link"
                                label={'引用到当前草稿 · ' + row.title}
                                disabled={row.blank}
                                onClick={() => insert(row)}
                              />
                              <IconAction
                                name="arrow"
                                label={'打开原会话 · ' + row.title}
                                onClick={() => {
                                  close(false)
                                  actions.open(row.id)
                                }}
                              />
                            </>
                          )}
                        </div>
                      )
                    })}
                  {preview && earlier && lines.length > 0 && (
                    <Action disabled={loading} onClick={() => void more()}>
                      加载更早消息
                    </Action>
                  )}
                  {preview &&
                    lines.map((l, i) => (
                      <article key={l.seq}>
                        {combined && (i === 0 || lines[i - 1]?.origin !== l.origin) && (
                          <small className="sat-thread-segment">
                            {rows.find((r) => r.id === l.origin)?.title ?? '历史段'}
                          </small>
                        )}
                        <div>
                          <b>
                            {l.role === 'user'
                              ? '用户'
                              : kernelName(
                                  rows.find((r) => r.id === l.origin)?.provider ?? preview.provider,
                                )}
                          </b>
                          <time>{new Date(l.time).toLocaleString()}</time>
                          <IconAction
                            name="chat"
                            label="仅引用这段文字"
                            onClick={() => {
                              // A quote never authorizes another snapshot or delegated action.
                              const plain = l.text
                                .replace(/dsh-session:/gi, 'dsh-session：')
                                .replace(/sat-delegate:/gi, 'sat-delegate：')
                              if (actions.quote(plain)) close(false)
                              else setError('草稿不可编辑，请稍后重试')
                            }}
                          />
                          {sid === (l.origin ?? preview.id) && (
                            <IconAction
                              label={'从第 ' + l.seq + ' 条消息派生会话'}
                              name="关系"
                              disabled={locked}
                              onClick={() => {
                                setCut(l.localSeq ?? l.seq)
                                setPreview(undefined)
                                setMode('branch')
                              }}
                            />
                          )}
                        </div>
                        {l.text}
                      </article>
                    ))}
                  {!loading && !error && !(preview ? lines : rows).length && (
                    <p>{preview ? '暂无可预览的文字' : '没有匹配的会话'}</p>
                  )}
                  {loading && <p role="status">正在加载…</p>}
                </div>
                {preview ? (
                  preview.id !== sid && (
                    <footer>
                      <Action
                        onClick={() => {
                          close(false)
                          actions.open(preview.id)
                        }}
                      >
                        打开原会话
                      </Action>
                      <Action className="main" onClick={() => insert(preview)}>
                        引用到草稿
                      </Action>
                    </footer>
                  )
                ) : mode === 'find' ? (
                  <small>发送时以只读快照引用，最多 3 条。输入 @ 可直接搜索会话或委派模型。</small>
                ) : (
                  <footer>
                    <Action
                      disabled={!rows.some((r) => r.id === sid && (!r.blank || r.link))}
                      onClick={() => {
                        setCombined(true)
                        setPreview(rows.find((r) => r.id === sid))
                      }}
                    >
                      连续阅读
                    </Action>
                    <Action disabled={locked || blank} onClick={() => setMode('branch')}>
                      派生新会话
                    </Action>
                  </footer>
                )}
              </>
            )}
            {error && <p role="alert">{error}</p>}
          </section>,
          document.body,
        )}
    </span>
  )
}
