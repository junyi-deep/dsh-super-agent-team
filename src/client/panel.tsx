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
import { AgentIcon } from './icons.tsx'
import { Editor, LimitsForm, labels, roleNames, modeNames, reviewNames, type Modal, type Run } from './forms.tsx'

type Reply<T> = { ok: true; value: T } | { ok: false }
export type Adapter = {
  recoverySnapshot: (id: string, wait: boolean) => Promise<Reply<{ kind: string; acpSessionId: string | null }>>
  agentSessionSnapshot: (
    id: string,
  ) => Promise<Reply<{ nativeCommands?: { commands: { name: string; description: string }[] } }>>
}
export type Props = {
  adapter: () => Adapter | undefined
  sid: string
  remote: TeamRemote
  open: (sid: string) => void
}
const tabs = ['任务', '成员', '消息', '关系', '审批', '设置'] as const
const picked = new Map<string, string>()
const needsPlan = (a: Task) => !a.approved && ['ready', 'blocked'].includes(a.phase)
function status(a: Task) {
  return needsPlan(a) ? '待批准' : labels[a.phase]
}
function Graph({ team, go }: { team: Team; go: (a: Task) => void }) {
  const layers = new Map<string, number>()
  const depth = (a: Task): number => {
    if (layers.has(a.id)) return layers.get(a.id)!
    const n = a.deps.length ? 1 + Math.max(...a.deps.map((d) => depth(team.tasks.find((b) => b.id === d)!))) : 0
    layers.set(a.id, n)
    return n
  }
  const heights: number[] = []
  const nodes = team.tasks.map((a) => {
    const col = depth(a),
      row = heights[col] ?? 0
    heights[col] = row + 1
    return { a, x: col * 232 + 4, y: row * 96 + 6 }
  })
  return (
    <div className="sat-scroll">
      <div className="sat-graph" style={{ width: heights.length * 232, height: Math.max(...heights, 1) * 96 }}>
        <svg width="100%" height="100%" aria-hidden>
          <defs>
            <marker
              id="sat-arrow"
              viewBox="0 0 8 8"
              markerWidth="6"
              markerHeight="6"
              refX="8"
              refY="4"
              orient="auto"
            >
              <path d="M0 0L8 4L0 8Z" fill="currentColor" />
            </marker>
          </defs>
          {nodes.flatMap(({ a, x, y }) =>
            a.deps.map((id) => {
              const prev = nodes.find((v) => v.a.id === id)!
              return (
                <path
                  key={a.id + id}
                  stroke="currentColor"
                  fill="none"
                  strokeWidth={1.5}
                  markerEnd="url(#sat-arrow)"
                  d={
                    'M' +
                    (prev.x + 184) +
                    ' ' +
                    (prev.y + 36) +
                    ' C' +
                    (prev.x + 216) +
                    ' ' +
                    (prev.y + 36) +
                    ' ' +
                    (x - 30) +
                    ' ' +
                    (y + 36) +
                    ' ' +
                    x +
                    ' ' +
                    (y + 36)
                  }
                />
              )
            }),
          )}
        </svg>
        {nodes.map(({ a, x, y }) => (
          <button key={a.id} data-phase={a.phase} onClick={() => go(a)} style={{ left: x, top: y }}>
            <strong>{a.title}</strong>
            <small>
              {team.members.find((m) => m.sid === a.sid)?.role} · {status(a)}
            </small>
          </button>
        ))}
      </div>
    </div>
  )
}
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
  const ids = team.members.map((m) => m.sid).join(',')
  useEffect(() => {
    let live = true
    void (async () => {
      for (const m of team.members) {
        if (!live) break
        const result = await query({ action: 'children', sid: m.sid })
        if (live && result?.children) setRows((x) => ({ ...x, [m.sid]: result.children! }))
      }
    })()
    return () => {
      live = false
    }
  }, [ids, counter])
  return (
    <>
      <div className="sat-line">
        <h3>原生子代理</h3>
        <button onClick={() => reload(counter + 1)}>刷新目录</button>
      </div>
      {team.members.map((m) => (
        <div key={m.sid}>
          <button className="link" onClick={() => open(m.sid)}>
            {rowsById(m.sid)?.title || m.role} · 父会话
          </button>
          {rows[m.sid]?.length === 0 && <small>暂无子代理记录</small>}
          {rows[m.sid]?.map((r) => (
            <div key={r.parent + r.id} style={{ paddingInlineStart: Math.min(8, r.depth) * 16 }}>
              {r.label}{' '}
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
    }
  }
  return (
    <>
      <button onClick={inspect}>{detail ? '收起' : '绑定与指令'}</button>
      {detail && <pre style={{ width: '100%' }}>{detail}</pre>}
    </>
  )
}
export function Panel({ sid, remote, open, adapter }: Props) {
  const [s, set] = useState<Snapshot>()
  const [error, warn] = useState('')
  const [busy, lock] = useState(false)
  const [selection, choose] = useState('')
  const [only, filter] = useState(false)
  const [tab, page] = useState<(typeof tabs)[number]>('任务')
  const [modal, edit] = useState<Modal>()
  const [focus, expand] = useState('')
  const [target, address] = useState('')
  const seq = useRef(0)
  async function refresh() {
    const n = ++seq.current
    try {
      const v = await remote.snapshot({})
      if (n !== seq.current) return
      if (!v.ok) throw v.error
      set(v.value)
    } catch (e) {
      if (n === seq.current) warn('读取失败 · ' + String(e))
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
    if (busy) return
    lock(true)
    warn('')
    try {
      const v = await query(q)
      if (v && v.note !== '已更新' && v.note !== '会话已创建') warn(v.note)
      await refresh()
      return v
    } finally {
      lock(false)
    }
  }
  if (!s) return <div className="sat">{error || '正在读取工作区…'}</div>
  const { data, sessions, workspaces } = s
  const row = (id: string) => sessions.find((r) => r.id === id)
  const wid = row(sid)?.wid ?? ''
  const dir = (id: string) => workspaces.find((w) => w.id === id)?.title ?? '不可用'
  const teams = data.teams.filter(
    (t) =>
      (t.wid === wid || t.members.some((m) => m.wid === wid)) && (!only || t.members.some((m) => m.sid === sid)),
  )
  const t = teams.find((t) => t.id === (selection || picked.get(wid))) ?? teams[0]
  const select = (id: string) => {
    choose(id)
    picked.set(wid, id)
    address('')
    edit(undefined)
    page('任务')
    expand('')
  }
  const cmd = (q: Command) => run({ team: t?.id, ...q })
  const form = (type: Modal['type'], id?: string) => {
    warn('')
    edit({ type, id })
  }
  const members = t?.members ?? [],
    tasks = t?.tasks ?? []
  const member = (id: string) => members.find((m) => m.sid === id)
  const who = (id: string) =>
    id === 'user'
      ? '我'
      : id === 'system'
        ? '调度器'
        : id === '*'
          ? '全员'
          : (member(id)?.role ?? row(id)?.title ?? '历史成员')
  const approvals = sessions.filter((r) => r.pending && (r.wid === wid || !!member(r.id)))
  const decisions = tasks.filter((a) => needsPlan(a) || a.phase === 'review' || a.phase === 'unknown')
  const count = decisions.length + approvals.length
  const done = tasks.filter((a) => a.phase === 'done').length
  function session(r: Row) {
    const m = member(r.id),
      e = engine(r.provider),
      paused = data.paused.includes(r.id)
    return (
      <div className="sat-item" key={r.id}>
        <AgentIcon agent={e} />
        <div className="sat-grow">
          <button className="link" disabled={r.archived} onClick={() => open(r.id)}>
            {r.title}
          </button>{' '}
          {m && (
            <b>
              {m.role}
              {t?.leader === r.id ? ' · 主代理' : ''}
            </b>
          )}
          <small>
            {names[e]} · {r.model || '默认'} · {dir(r.wid)}
            {m ? ' · ' + roleNames[m.level] : ''} ·{' '}
            {r.archived ? '已归档' : r.pending ? '待审批' : r.running ? '运行中' : paused ? '队列暂停' : '空闲'}
          </small>
        </div>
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
    )
  }
  function task(a: Task) {
    const action = (action: Command['action']) => cmd({ action, task: a.id })
    const ready = ['ready', 'blocked'].includes(a.phase)
    return (
      <section className="sat-task" key={a.id} data-phase={a.phase}>
        <div className="sat-line">
          <span className="sat-state">{status(a)}</span>
          <button className="link sat-grow" onClick={() => expand(a.id === focus ? '' : a.id)}>
            {a.title}
          </button>
          <button className="link" disabled={!row(a.sid)} onClick={() => open(a.sid)}>
            {who(a.sid)}
          </button>
          {needsPlan(a) && <button onClick={() => action('approve')}>批准</button>}
          {a.phase === 'review' && (
            <>
              <button onClick={() => form('reject', a.id)}>退回</button>
              <button className="main" onClick={() => action('approve')}>
                通过
              </button>
            </>
          )}
          {['failed', 'unknown', 'cancelled'].includes(a.phase) && (
            <button onClick={() => form('retry', a.id)}>重试</button>
          )}
        </div>
        {focus === a.id && (
          <div className="sat-details">
            <small>
              {reviewNames[a.review]} · 优先级 {a.priority} · 尝试 {a.attempt} 次 · 写入{' '}
              {a.files.join('，') || '未声明'}
            </small>
            {!!a.deps.length && <p>依赖 {a.deps.map((id) => tasks.find((x) => x.id === id)?.title).join('、')}</p>}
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
              {(ready || a.phase === 'failed') && (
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
                <button onClick={() => action('interrupt')}>{a.phase === 'running' ? '中断' : '取消任务'}</button>
              )}
            </div>
          </div>
        )}
      </section>
    )
  }
  return (
    <div className="sat" data-team-panel="">
      <header className="sat-line">
        <div className="sat-grow">
          <small>{dir(wid)} / 工作区编排</small>
          {t ? (
            <select aria-label="选择团队" disabled={!!modal} value={t.id} onChange={(e) => select(e.target.value)}>
              {teams.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                  {x.wid !== wid ? ' · 来自 ' + dir(x.wid) : ''}
                </option>
              ))}
            </select>
          ) : (
            <h2>会话协作</h2>
          )}
        </div>
        <label className="sat-check">
          <input
            type="checkbox"
            disabled={!!modal}
            checked={only}
            onChange={(e) => {
              filter(e.target.checked)
              choose('')
              address('')
            }}
          />
          仅当前会话
        </label>
        <button className={t ? '' : 'main'} disabled={!wid || !!modal} onClick={() => form('team')}>
          新建团队
        </button>
      </header>
      {error && (
        <div className="sat-error" role="alert">
          {error}
          <button onClick={() => warn('')}>关闭</button>
        </div>
      )}
      {!wid && <p>请从工作区的主会话打开编排。</p>}
      {modal ? (
        <Editor
          key={modal.type}
          {...{ modal, s, t, sid, wid, run, query, open, select, busy }}
          close={() => edit(undefined)}
        />
      ) : !t ? (
        <>
          <p>选择负责人，添加已有会话或新建成员。不同工作区的会话可以共同参与一个团队。</p>
          <h3>本工作区的会话</h3>
          {sessions.filter((r) => r.wid === wid && !r.child && !r.archived).map(session)}
        </>
      ) : (
        <div key={t.id}>
          <div className="sat-line">
            <b>
              {modeNames[t.mode]}
              {t.paused ? ' · 已暂停' : ''}
            </b>
            <p className="sat-grow">{t.goal || '暂未设置共同目标'}</p>
            <button onClick={() => cmd({ action: 'pause', flag: !t.paused })}>
              {t.paused ? '恢复派发' : '暂停派发'}
            </button>
            <button onClick={() => form('stop')}>停止</button>
          </div>
          <nav>
            {tabs.map((x) => (
              <button key={x} aria-current={tab === x} onClick={() => page(x)}>
                {x}
                {x === '审批' && count ? ' ' + count : x === '成员' ? ' ' + members.length : ''}
              </button>
            ))}
          </nav>
          {tab === '任务' && (
            <>
              <div className="sat-line">
                <strong className="sat-grow">
                  已完成 {done} / {tasks.length}
                </strong>
                {t.leader && t.mode !== 'manual' && (
                  <button disabled={busy || t.paused} onClick={() => cmd({ action: 'propose' })}>
                    请主代理规划
                  </button>
                )}
                {tasks.some(needsPlan) && (
                  <button onClick={() => cmd({ action: 'plan', revision: data.revision })}>批准当前计划</button>
                )}
                {!!tasks.length && <button onClick={() => form('wait')}>等待通知</button>}
                <button
                  className="main"
                  disabled={!members.some((m) => m.level === 'work' || m.level === 'manage')}
                  onClick={() => form('task')}
                >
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
              {sessions.filter((r) => r.wid === wid && !r.child && !r.archived && !member(r.id)).map(session)}
            </>
          )}
          {tab === '消息' && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const f = e.currentTarget
                  const v = new FormData(f)
                  if (
                    await cmd({
                      action: 'message',
                      sid: target || undefined,
                      text: String(v.get('body')),
                      task: String(v.get('task')) || undefined,
                    })
                  )
                    f.reset()
                }}
              >
                <textarea
                  name="body"
                  rows={3}
                  maxLength={12000}
                  aria-label="消息"
                  placeholder="写给团队，或选择要唤醒的成员…"
                  required
                />
                <div className="sat-line">
                  <select aria-label="消息接收者" value={target} onChange={(e) => address(e.target.value)}>
                    <option value="">仅留言</option>
                    <option value="*">@全员</option>
                    {members
                      .filter((m) => m.level !== 'read')
                      .map((m) => (
                        <option key={m.sid} value={m.sid}>
                          @{m.role}
                        </option>
                      ))}
                  </select>
                  <select aria-label="关联任务" name="task">
                    <option value="">不关联任务</option>
                    {tasks.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                  <button disabled={busy} className="main">
                    {target ? '发送并唤醒' : '发送'}
                  </button>
                </div>
              </form>
              {[...t.messages].reverse().map((m) => (
                <div key={m.id} className="sat-post">
                  <button className="link" disabled={!row(m.from)} onClick={() => open(m.from)}>
                    {who(m.from)}
                  </button>{' '}
                  {m.to && '→ ' + who(m.to)} · {new Date(m.at).toLocaleString()}{' '}
                  {tasks.find((a) => a.id === m.task)?.title}
                  <p>{m.text}</p>
                </div>
              ))}
              {data.jobs
                .filter((j) => j.tid === t.id && j.phase !== 'received')
                .map((j) => (
                  <small key={j.id}>
                    {who(j.sid)} ·{' '}
                    {
                      { queued: '排队', unknown: '待核对', cancelled: '取消', sent: '已投递', received: '已接收' }[
                        j.phase
                      ]
                    }{' '}
                    · {j.body.slice(0, 64)}
                  </small>
                ))}
            </>
          )}
          {tab === '关系' && (
            <>
              <h3>团队分工</h3>
              <div className="sat-tree">
                <strong>{t.leader ? who(t.leader) : t.name}</strong>
                <div>
                  {members
                    .filter((m) => m.sid !== t.leader)
                    .map((m) => (
                      <button key={m.sid} disabled={!row(m.sid)} onClick={() => open(m.sid)}>
                        <AgentIcon agent={engine(m.provider)} />
                        {m.role} · {row(m.sid)?.title} · {dir(m.wid)}
                      </button>
                    ))}
                </div>
              </div>
              <h3>任务依赖</h3>
              {tasks.length ? (
                <Graph
                  team={t}
                  go={(a) => {
                    page('任务')
                    expand(a.id)
                  }}
                />
              ) : (
                <p>添加任务后，在这里查看前置关系。</p>
              )}
              <Children rowsById={row} team={t} query={query} open={open} />
            </>
          )}
          {tab === '审批' && (
            <>
              {!count && <p>暂无待处理事项。</p>}
              {approvals.map((r) => (
                <div key={r.id} className="sat-item">
                  {r.title} · {r.pending} 项待处理<button onClick={() => open(r.id)}>前往原生审批</button>
                </div>
              ))}
              {decisions.map(task)}
            </>
          )}
          {tab === '设置' && (
            <>
              <div className="sat-line">
                <label>
                  执行模式
                  <select
                    value={t.mode}
                    onChange={(e) => cmd({ action: 'mode', mode: e.target.value as Team['mode'] })}
                  >
                    {modes.map((m) => (
                      <option key={m} value={m}>
                        {modeNames[m]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  主代理
                  <select
                    value={t.leader}
                    onChange={(e) => cmd({ action: 'leader', sid: e.target.value || undefined })}
                  >
                    <option value="">无</option>
                    {members
                      .filter((m) => ['manage', 'work'].includes(m.level))
                      .map((m) => (
                        <option key={m.sid} value={m.sid}>
                          {m.role}
                        </option>
                      ))}
                  </select>
                </label>
                <button onClick={() => form('rename')}>编辑目标</button>
                <button onClick={() => form('template')}>保存模板</button>
              </div>
              <p>自主模式允许管理成员直接派发。变更主代理会授予管理权限，原成员保留已有授权。</p>
              {data.templates.map((x) => (
                <div key={x.id} className="sat-line">
                  {x.name} · {x.roles.length} 个角色<button onClick={() => form('forget', x.id)}>删除模板</button>
                </div>
              ))}
              <h3>团队限制</h3>
              <p>已报告 {t.used} token。0 表示不限，未上报的用量无法计入。</p>
              <LimitsForm limits={t.limits} team={t.id} run={run} />
              <h3>全局限制</h3>
              <LimitsForm limits={data.limits} run={run} />
              <hr />
              <button onClick={() => form('disband')}>解散团队</button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
