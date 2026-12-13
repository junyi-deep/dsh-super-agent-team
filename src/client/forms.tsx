import { participant, status } from './presentation.ts'
import { useState, useEffect, type ReactNode } from 'react'
import {
  names,
  engine,
  modes,
  levels,
  reviews,
  type Snapshot,
  type Team,
  type Command,
  type Limits,
  type Member,
  type Task,
  type Row,
  type Result,
} from '../shared/schema.ts'
export const roleNames = { read: '引用 · 只读', chat: '通信', work: '协作', manage: '管理' }
export const modeNames = { manual: '手动', plan: '协作', auto: '自主' }
export const reviewNames = { self: '执行者交付', human: '人工验收', agent: '成员评审', check: '工具输出匹配' }
export const listLabel = (r: Row) => names[engine(r.provider)] + ' · ' + r.title
export type Modal = {
  type:
    | 'team'
    | 'task'
    | 'member'
    | 'spawn'
    | 'handoff'
    | 'assign'
    | 'wait'
    | 'rename'
    | 'reject'
    | 'template'
    | 'stop'
    | 'disband'
    | 'remove'
    | 'forget'
    | 'retry'
  id?: string
}
export type Run = (q: Command) => Promise<Result | undefined>
export function LimitsForm({ limits, run, team }: { limits: Limits; run: Run; team?: string }) {
  const text = {
    parallel: '并行数',
    depth: '委派深度',
    retries: '重试次数',
    hops: '消息跳数',
    minutes: '单次分钟',
    tokens: '累计 token',
    members: '成员上限',
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        void run({
          action: 'limits',
          team,
          limits: Object.fromEntries(Object.keys(text).map((k) => [k, Number(f.get(k))])) as Limits,
        })
      }}
    >
      <div className="sat-grid">
        {(Object.keys(text) as (keyof Limits)[]).map((k) => (
          <label key={k}>
            {text[k]}
            <input
              required
              type="number"
              min={k === 'tokens' || k === 'retries' ? 0 : 1}
              name={k}
              defaultValue={limits[k]}
            />
          </label>
        ))}
      </div>
      <button>保存{team ? '团队' : '全局'}限制</button>
    </form>
  )
}
export function Editor({
  modal,
  s,
  t,
  run,
  sid,
  wid,
  close,
  select,
  open,
  busy,
  query,
}: {
  modal: Modal
  s: Snapshot
  t?: Team
  run: Run
  query: Run
  sid: string
  wid: string
  close: () => void
  select: (id: string) => void
  open: (id: string) => void
  busy: boolean
}) {
  const { type, id } = modal
  const old = t?.members.find((m) => m.sid === id)
  const task = t?.tasks.find((a) => a.id === id)
  const roles = t?.members ?? [],
    workers = roles.filter((m) => ['work', 'manage'].includes(m.level))
  const rows = s.sessions.filter((r) => !r.archived && !r.child && r.wid)
  const [workspace, dir] = useState(old?.wid ?? wid)
  const [provider, choose] = useState(
    s.sessions.find((r) => r.id === sid)?.provider || s.providers[0]?.id || '',
  )
  const [models, setModels] = useState<string[]>([])
  const [review, setReview] = useState<string>('self')
  const [template, setTemplate] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [loading, setLoading] = useState(false)
  const [attempt, reload] = useState(0)
  const [member, setMember] = useState(old?.sid ?? '')
  const [level, setLevel] = useState<Member['level']>(old?.level ?? 'work')
  const templateData = s.data.templates.find((x) => x.id === template)
  const create = type === 'spawn' || type === 'handoff'
  useEffect(() => {
    let live = true
    if (create && provider) {
      setLoading(true)
      setModels([])
      void query({ action: 'models', provider }).then((v) => {
        if (live) {
          setModels(v?.models ?? [])
          setLoading(false)
        }
      })
    }
    return () => {
      live = false
    }
  }, [provider, attempt])
  useEffect(() => {
    if (type === 'handoff')
      void query({ action: 'preview', sid: id ?? sid }).then((v) => setExcerpt(v?.note ?? ''))
  }, [])
  const name = {
    team: '新建团队',
    task: '添加任务',
    member: old ? '编辑成员' : '引用会话',
    spawn: '新建成员会话',
    handoff: '交接到新会话',
    assign: '编辑分工与依赖',
    wait: '登记等待条件',
    rename: '编辑目标',
    reject: '退回修改',
    template: '保存团队模板',
    stop: '停止团队',
    disband: '解散团队',
    remove: '移除成员',
    forget: '删除模板',
    retry: '确认重新执行',
  }[type]
  const who = (id: string) =>
    participant(
      id,
      roles,
      (sid) => s.sessions.find((x) => x.id === sid),
      (wid) => s.workspaces.find((w) => w.id === wid)?.title ?? wid,
    )
  const opts = (items: Member[]) =>
    items.map((m) => (
      <option key={m.sid} value={m.sid}>
        {m.role} · {who(m.sid)}
      </option>
    ))
  const input = (label: string, field: string, value = '', required = true) => (
    <label>
      {label}
      <input name={field} defaultValue={value} maxLength={160} required={required} />
    </label>
  )
  const text = (label: string, field: string, value = '', required = false) => (
    <label>
      {label}
      <textarea
        name={field}
        defaultValue={value}
        required={required}
        maxLength={field === 'instructions' ? 5000 : 12000}
        rows={3}
      />
    </label>
  )
  const check = (label: string, field: string, initial = false) => (
    <label className="sat-check">
      <input type="checkbox" name={field} defaultChecked={initial} />
      {label}
    </label>
  )
  const members = (role: string, level: Member['level']) => (
    <>
      {input('角色', 'role', role)}
      <label>
        授权范围
        <select name="level" defaultValue={level}>
          {levels.map((l) => (
            <option key={l} value={l}>
              {roleNames[l]}
            </option>
          ))}
        </select>
      </label>
      {text('角色指令', 'instructions', old?.instructions)}
    </>
  )
  const taskList = (a?: Task) => (
    <fieldset>
      <legend>{a ? '前置任务' : type === 'wait' ? '等待任务' : '前置任务'}</legend>
      {t?.tasks
        .filter((x) => x !== a)
        .map((x) => (
          <label className="sat-check" key={x.id}>
            <input name="deps" type="checkbox" value={x.id} defaultChecked={a?.deps.includes(x.id)} />
            {x.title} · {status(x)}
          </label>
        ))}
    </fieldset>
  )
  const target = (
    <label>
      工作区
      <select
        disabled={!!old}
        value={workspace}
        onChange={(e) => {
          dir(e.target.value)
          setMember('')
          setLevel(e.target.value === wid ? 'work' : 'read')
        }}
      >
        {s.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.title} · {w.path}
          </option>
        ))}
      </select>
    </label>
  )
  const confirm = {
    stop: '停止派发，取消未完成任务。仅尝试中断本团队明确拥有的回合。',
    disband: '将删除团队、消息和任务。所有原生会话与文件会保留。',
    remove: '移除团队引用，保留原生会话与文件。',
    forget: '现有团队会保留。',
    retry: '请先检查原生会话和文件。重试可能重复之前的写入。',
  }
  async function submit(f: FormData) {
    const get = (k: string) => String(f.get(k) ?? '').trim() || undefined
    const title = get('title'),
      body = get('text'),
      role = get('role'),
      instructions = String(f.get('instructions') ?? ''),
      flag = f.has('flag')
    const base = { team: t?.id, task: task?.id }
    let q: Command
    switch (type) {
      case 'team':
        q = {
          action: 'team',
          title,
          text: body,
          workspace: wid,
          template: templateData?.id,
          deps: templateData?.roles.map((_, i) => String(f.get('slot' + i))),
          sid: get('leader'),
          mode: get('mode') as Team['mode'],
        }
        break
      case 'member':
        q = {
          action: 'member',
          team: t?.id,
          sid: member,
          role,
          level: get('level') as Member['level'],
          instructions,
        }
        break
      case 'spawn':
      case 'handoff':
        q = {
          action: type,
          team: type === 'spawn' ? t?.id : undefined,
          sid: type === 'handoff' ? (id ?? sid) : undefined,
          title,
          workspace,
          provider,
          model: get('model'),
          text: body,
          role,
          level: get('level') as Member['level'],
          instructions,
        }
        break
      case 'task':
      case 'assign':
      case 'wait':
        q = {
          ...base,
          action: type,
          title,
          sid: get('sid'),
          text: body,
          flag,
          deps: f.getAll('deps').map(String),
          priority: Number(get('priority') ?? 0),
          review: get('review') as Task['review'],
          reviewer: get('reviewer'),
          proof: get('proof'),
          files: get('files')
            ?.split(/[,，\n]/)
            .map((x) => x.trim())
            .filter(Boolean),
          minutes: type === 'wait' ? Number(get('minutes')) : undefined,
        }
        break
      case 'forget':
        q = { action: type, template: id }
        break
      case 'rename':
      case 'template':
      case 'remove':
      case 'reject':
      case 'disband':
      case 'stop':
      case 'retry':
        q = { ...base, action: type, title, text: body, sid: old?.sid, flag: type === 'retry' }
        break
    }
    const result = await run(q)
    if (!result) return
    if (type === 'team' && result.id) select(result.id)
    if (type === 'handoff' && result.id) open(result.id)
    close()
  }
  let body: ReactNode
  if (type === 'team')
    body = (
      <>
        {input('团队名称', 'title')}
        {text('共同目标', 'text')}
        <label>
          执行方式
          <select name="mode" defaultValue="plan">
            {modes.map((x) => (
              <option key={x} value={x}>
                {modeNames[x]}
              </option>
            ))}
          </select>
        </label>
        <p>协作模式先确认计划。自主模式允许负责人派发任务、创建成员并使用模型额度。</p>
        {s.data.templates.length > 0 && (
          <label>
            套用模板
            <select value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">不使用模板</option>
              {s.data.templates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {templateData ? (
          templateData.roles.map((r, i) => (
            <label key={i}>
              {r.role} · {roleNames[r.level]} {templateData.leader === i ? ' · 负责人' : ''}
              <select required name={'slot' + i} defaultValue="">
                <option disabled value="">
                  选择已有会话 · 建议 {names[engine(r.provider)]} {r.model}
                </option>
                {rows
                  .filter((x) => x.wid === wid)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {listLabel(x)}
                    </option>
                  ))}
              </select>
            </label>
          ))
        ) : (
          <label>
            负责人
            <select name="leader" defaultValue={sid}>
              <option value="">暂不指定</option>
              {rows
                .filter((x) => x.wid === wid)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {listLabel(x)}
                  </option>
                ))}
            </select>
          </label>
        )}
      </>
    )
  else if (type === 'rename' || type === 'template')
    body = (
      <>
        {input(type === 'rename' ? '团队名称' : '模板名称', 'title', t?.name)}
        {type === 'rename' ? (
          text('共同目标', 'text', t?.goal)
        ) : (
          <p>保留角色、授权、指令和模型偏好。新团队需要重新指定会话。</p>
        )}
      </>
    )
  else if (type === 'member')
    body = (
      <>
        {target}
        <label>
          引用已有会话
          <select required value={member} disabled={!!old} onChange={(e) => setMember(e.target.value)}>
            <option value="" disabled>
              选择会话
            </option>
            {rows
              .filter((r) => r.wid === workspace && (r.id === old?.sid || !roles.some((m) => m.sid === r.id)))
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {listLabel(r)}
                </option>
              ))}
          </select>
        </label>
        <div key={member + level}>
          {members(old?.role ?? rows.find((x) => x.id === member)?.title ?? '', level)}
        </div>
        <p>引用不会改变目录权限。共享会话会保留其他团队的对话上下文。</p>
      </>
    )
  else if (create)
    body = (
      <>
        {target}
        {input('会话名称', 'title')}
        <label>
          内核 / 提供商
          <select value={provider} required onChange={(e) => choose(e.target.value)}>
            {s.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          模型
          <select key={provider} name="model" required disabled={loading || !models.length}>
            {models.length ? (
              models.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))
            ) : (
              <option value="">{loading ? '读取中…' : '暂无模型，请检查账户或适配器'}</option>
            )}
          </select>
        </label>
        {!models.length && !loading && (
          <button type="button" onClick={() => reload(attempt + 1)}>
            重新读取模型
          </button>
        )}
        {type === 'spawn' ? (
          members('执行者', 'work')
        ) : (
          <>
            <label>
              交接内容
              <textarea
                required
                name="text"
                rows={8}
                maxLength={12000}
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
              />
            </label>
            <p>只会发送上方文字。确认敏感信息已移除后，新会话将立即运行一轮。</p>
          </>
        )}
      </>
    )
  else if (type === 'task' || type === 'assign')
    body = (
      <>
        {type === 'task' && (
          <>
            {input('任务名称', 'title')}
            {text('要求与验收标准', 'text')}
          </>
        )}
        <label>
          执行者
          <select required name="sid" defaultValue={task?.sid}>
            {opts(workers)}
          </select>
        </label>
        {type === 'task' && (
          <>
            <label>
              验收方式
              <select name="review" value={review} onChange={(e) => setReview(e.target.value)}>
                {reviews.map((r) => (
                  <option value={r} key={r}>
                    {reviewNames[r]}
                  </option>
                ))}
              </select>
            </label>
            {review === 'agent' && (
              <label>
                评审者
                <select name="reviewer" required>
                  {opts(workers)}
                </select>
              </label>
            )}
            {review === 'check' && input('成功工具输出需包含', 'proof')}
            <details className="sat-extra">
              <summary>写入路径和优先级</summary>
              {input('声明写入路径 · 逗号分隔', 'files', '', false)}
              <label>
                优先级
                <input type="number" name="priority" min="-999" max="999" defaultValue="0" />
              </label>
            </details>
          </>
        )}
        {!!t?.tasks.length && taskList(task)}
        {t?.mode !== 'auto' && type === 'task' && check('创建并批准执行', 'flag', t?.mode === 'manual')}
      </>
    )
  else if (type === 'wait')
    body = (
      <>
        <label>
          唤醒
          <select required name="sid" defaultValue={t?.leader}>
            {opts(roles.filter((x) => x.level !== 'read'))}
          </select>
        </label>
        {taskList()}
        {check('任一完成即唤醒', 'flag')}
        <label>
          超时分钟
          <input required name="minutes" type="number" defaultValue="30" min="1" max="1440" />
        </label>
      </>
    )
  else if (type === 'reject') body = text('修改意见', 'text', '', true)
  else body = <p>{confirm[type]}</p>
  return (
    <form
      aria-label={name}
      className="sat-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !(create && (loading || !models.length))) void submit(new FormData(e.currentTarget))
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || busy) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          e.currentTarget.requestSubmit()
        }
      }}
    >
      <div className="sat-line">
        <h3 tabIndex={-1}>{name}</h3>
        <button type="button" disabled={busy} onClick={close}>
          取消
        </button>
      </div>
      <div className="sat-fields">{body}</div>
      <div className="sat-submit">
        <button
          disabled={busy || (create && (loading || !models.length))}
          className={['stop', 'disband', 'remove', 'forget'].includes(type) ? 'danger main' : 'main'}
        >
          {busy
            ? '正在提交…'
            : type === 'handoff'
              ? '新建并发送'
              : type === 'task' && t?.mode === 'auto'
                ? '添加并执行'
                : type === 'task'
                  ? '添加任务'
                  : type === 'team'
                    ? '创建团队'
                    : type === 'spawn'
                      ? '创建会话'
                      : '确认'}
        </button>
      </div>
    </form>
  )
}
