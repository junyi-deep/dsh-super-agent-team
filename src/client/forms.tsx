import { Disclosure } from './action.tsx'
import type { ModelProviderGroup } from '@deepseek-ai/dsh-api-settings-controller/types'
import { modelDetail, providerOption } from './kernels.ts'
import { seatProvider } from '../shared/seats.ts'
import { sessionSuffixes } from './team-flow.ts'
import { Choice } from './choice.tsx'
import { participant, status, roleLabel } from './presentation.ts'
import { useState, useEffect, type ReactNode } from 'react'
import {
  autoApproves,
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
export const listLabel = (r: Row) => names[r.engine ?? engine(r.provider)] + ' · ' + r.title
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
    | 'forget'
    | 'retry'
  id?: string
  reference?: string
}
export type Run = (q: Command) => Promise<Result | undefined>
export function TeamModeChoice({ t, busy, run }: { t: Team; busy: boolean; run: Run }) {
  return (
    <label>
      执行模式
      <Choice
        label="执行模式"
        value={t.mode}
        disabled={busy}
        onChange={(mode) => run({ team: t.id, action: 'mode', mode: mode as Team['mode'] })}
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
  )
}
export function MemberProviderChoice({
  t,
  busy,
  run,
  providers,
  groups,
}: {
  t: Team
  busy: boolean
  run: Run
  providers: Snapshot['providers']
  groups?: readonly ModelProviderGroup[]
}) {
  return (
    <label>
      新成员默认内核
      <Choice
        label="新成员默认内核"
        disabled={busy}
        value={t.memberProvider ?? ''}
        placeholder="当前内核不可用，请重新选择"
        items={[
          { id: '', label: '自动 · 按建议或当前会话' },
          ...providers.map((p) => providerOption(p, groups)),
        ]}
        onChange={(provider) =>
          run({ team: t.id, action: 'memberProvider', provider: provider || undefined })
        }
      />
    </label>
  )
}

export function LimitsForm({ limits, run, team }: { limits: Limits; run: Run; team?: string }) {
  const text = {
    parallel: '并行数',
    depth: '委派深度',
    retries: '重试次数',
    hops: '消息跳数',
    minutes: '单次时限（分钟）',
    tokens: '累计 Token',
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
              max={
                {
                  parallel: 32,
                  depth: 16,
                  retries: 5,
                  hops: 100,
                  minutes: 1440,
                  tokens: 100000000,
                  members: 100,
                }[k]
              }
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
  groups,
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
  groups: readonly ModelProviderGroup[]
  modal: Modal
  s: Snapshot
  t?: Team
  run: Run
  query: Run
  sid: string
  wid: string
  close: (saved: boolean) => void
  select: (id: string) => void
  open: (id: string) => void
  busy: boolean
}) {
  const { type, id } = modal
  const old = type === 'handoff' ? t?.members.find((m) => m.sid === id) : undefined
  const task = t?.tasks.find((a) => a.id === id)
  const [reviewVersion] = useState(task?.deliveryVersion ?? 0)
  const staleReview =
    type === 'reject' && (task?.phase !== 'review' || (task.deliveryVersion ?? 0) !== reviewVersion)
  const roles = t?.members ?? [],
    workers = roles.filter((m) => ['work', 'manage'].includes(m.level))
  const rows = s.sessions.filter((r) => !r.archived && !r.child && r.wid)
  const vacancy = task?.vacancy
  const reference =
    type === 'member' && modal.reference ? rows.find((r) => r.id === modal.reference) : undefined
  const initial = vacancy && t ? t.wid : (reference?.wid ?? old?.wid ?? wid)
  const [workspace, dir] = useState(initial)
  const [provider, choose] = useState(
    vacancy
      ? (seatProvider(vacancy.engine, s.providers, t) ?? '')
      : (type === 'spawn' && t?.memberProvider) ||
          s.sessions.find((r) => r.id === sid)?.provider ||
          s.providers[0]?.id ||
          '',
  )
  const [models, setModels] = useState<string[]>([])
  const [review, setReview] = useState<string>('self')
  const [template, setTemplate] = useState('')
  const [excerpt, setExcerpt] = useState('')
  const [loading, setLoading] = useState(false)
  const [attempt, reload] = useState(0)
  const [member, setMember] = useState(reference?.id ?? old?.sid ?? '')
  const home = t?.wid ?? wid
  const [level, setLevel] = useState<Member['level']>(old?.level ?? (initial === home ? 'work' : 'read'))
  const [executor, setExecutor] = useState(task?.sid ?? workers[0]?.sid ?? '')
  const templateData = s.data.templates.find((x) => x.id === template)
  const create = type === 'spawn' || type === 'handoff'
  useEffect(() => {
    let live = true
    if (create && provider && s.providers.some((p) => p.id === provider)) {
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
    member: '引用会话',
    spawn: '新建成员会话',
    handoff: '交接到新会话',
    assign: '编辑分工与依赖',
    wait: '登记等待条件',
    rename: '编辑目标',
    reject: '退回修改',
    template: '保存团队模板',
    stop: '停止团队',
    disband: '解散团队',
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
  const actionLabel: Partial<Record<Modal['type'], string>> = {
    handoff: '新建并发送',
    task: t && autoApproves(t) ? '添加并执行' : '添加任务',
    team: '创建团队',
    spawn: vacancy ? '创建并分配' : '创建会话',
    member: vacancy ? '授权协作并分配' : '确认引用',
    stop: '停止团队',
    disband: '解散团队',
    forget: '删除模板',
    retry: '重新执行',
  }
  const suffixes = sessionSuffixes(rows)
  const sessionItem = (x: Row) => {
    const suffix = suffixes.has(x.id) ? ' · ' + suffixes.get(x.id) : ''
    return { id: x.id, label: listLabel(x) + suffix, provider: x.provider, caption: x.title + suffix }
  }
  const localRows = rows.filter((x) => x.wid === wid).map(sessionItem)
  const available = rows.filter(
    (r) => r.wid === workspace && (r.id === old?.sid || !roles.some((m) => m.sid === r.id)),
  )
  const opts = (items: Member[]) =>
    items.map((m) => ({
      id: m.sid,
      label: roleLabel(m.role, who(m.sid)),
      provider: rows.find((x) => x.id === m.sid)?.provider,
    }))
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
  const members = (role: string) => (
    <>
      {input('角色', 'role', role)}
      <label>
        授权范围
        <Choice
          label="授权范围"
          name="level"
          value={level}
          onChange={(id) => setLevel(id as Member['level'])}
          items={levels.map((id) => ({ id, label: roleNames[id] }))}
        />
      </label>
      <details className="sat-extra">
        <Disclosure title="角色指令">角色指令 · 可选</Disclosure>
        {text('角色指令', 'instructions', old?.instructions)}
      </details>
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
      <Choice
        label="工作区"
        disabled={!!old}
        value={workspace}
        onChange={(id) => {
          dir(id)
          setMember('')
          setLevel(id === home ? 'work' : 'read')
        }}
        items={s.workspaces.map((w) => ({ id: w.id, label: w.title + ' · ' + w.path }))}
      />
    </label>
  )
  const confirm = {
    stop: '停止派发，取消未完成任务。仅尝试中断本团队明确拥有的回合。',
    disband: '将删除团队、消息和任务。所有原生会话与文件会保留。',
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
          task: vacancy ? task?.id : undefined,
          role,
          level: get('level') as Member['level'],
          instructions,
        }
        break
      case 'spawn':
      case 'handoff':
        q = {
          action: type,
          task: vacancy ? task?.id : undefined,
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
          mission: get('mission'),
          unit: get('unit'),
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
      case 'reject':
        if (staleReview) return
        q = { ...base, action: type, text: body, deliveryVersion: reviewVersion }
        break
      case 'rename':
      case 'template':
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
    close(true)
  }
  let body: ReactNode
  if (type === 'team')
    body = (
      <>
        {input('团队名称', 'title')}
        {text('共同目标', 'text')}
        <label>
          执行方式
          <Choice
            label="执行方式"
            name="mode"
            defaultValue="plan"
            items={modes.map((id) => ({ id, label: modeNames[id] }))}
          />
        </label>
        <p>协作模式默认先确认计划。自主模式默认自动审批，允许主控创建成员并使用模型额度。</p>
        {s.data.templates.length > 0 && (
          <label>
            套用模板
            <Choice
              label="套用模板"
              value={template}
              onChange={setTemplate}
              items={[
                { id: '', label: '不使用模板' },
                ...s.data.templates.map((x) => ({ id: x.id, label: x.name })),
              ]}
            />
          </label>
        )}
        {templateData ? (
          templateData.roles.map((r, i) => (
            <label key={i}>
              {r.role} · {roleNames[r.level]} {templateData.leader === i ? ' · 负责人' : ''}
              <Choice
                label={r.role}
                required
                name={'slot' + i}
                placeholder={'选择已有会话 · 建议 ' + names[engine(r.provider)] + ' ' + r.model}
                items={localRows}
              />
            </label>
          ))
        ) : (
          <label>
            负责人
            <Choice
              label="负责人"
              name="leader"
              defaultValue={sid}
              items={[{ id: '', label: '暂不指定' }, ...localRows]}
            />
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
          <Choice
            label="引用已有会话"
            required
            value={member}
            onChange={setMember}
            placeholder={available.length ? '选择会话' : '当前工作区没有可引用的会话'}
            items={available.map(sessionItem)}
          />
        </label>
        <div key={member}>
          {members(vacancy?.role ?? old?.role ?? rows.find((x) => x.id === member)?.title ?? '')}
        </div>
        <p>{workspace !== home ? '跨工作区默认只读。' : ''}引用保留原会话上下文，目录权限不变。</p>
      </>
    )
  else if (create)
    body = (
      <>
        {target}
        {input('会话名称', 'title', vacancy?.role)}
        <label>
          内核 / 提供商
          <Choice
            label="内核 / 提供商"
            value={provider}
            required
            placeholder={provider ? '内核不可用，请重新选择' : '请选择内核和账号'}
            onChange={choose}
            items={s.providers.map((p) => providerOption(p, groups))}
          />
        </label>
        <label>
          模型
          <Choice
            label="模型"
            key={provider}
            name="model"
            required
            disabled={loading || !models.length}
            placeholder={models.length ? undefined : loading ? '读取中…' : '暂无模型，请检查账户或适配器'}
            items={models.map((id) => {
              const model = groups.find((g) => g.id === provider)?.models.find((m) => m.id === id)
              return {
                id,
                label: id,
                caption: model?.name ?? id,
                provider,
                detail: model && modelDetail(model),
              }
            })}
          />
        </label>
        {!models.length && !loading && (
          <button type="button" onClick={() => reload(attempt + 1)}>
            重新读取模型
          </button>
        )}
        {type === 'spawn' ? (
          members(vacancy?.role ?? '执行者')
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
            <Choice
              label="所属主任务"
              name="mission"
              items={[
                { id: '', label: '新建主任务' },
                ...(t?.missions ?? [])
                  .filter((r) => !r.accepted && !r.archived)
                  .map(({ id, title }) => ({ id, label: title })),
              ]}
            />
            <input
              name="unit"
              aria-label="交付物名称"
              placeholder="交付物名称 · 同名步骤归为一个子任务"
              maxLength={160}
            />
            {input('步骤名称', 'title')}
            {text('要求与验收标准', 'text')}
          </>
        )}
        <label>
          执行者
          <Choice
            label="执行者"
            required
            name="sid"
            value={executor}
            onChange={setExecutor}
            items={opts(workers)}
          />
        </label>
        {type === 'task' && (
          <>
            <label>
              验收方式
              <Choice
                label="验收方式"
                name="review"
                value={review}
                onChange={setReview}
                items={reviews.map((id) => ({ id, label: reviewNames[id] }))}
              />
            </label>
            {review === 'agent' && (
              <label>
                评审者
                <Choice
                  label="评审者"
                  key={executor}
                  name="reviewer"
                  required
                  placeholder={workers.length < 2 ? '请先添加另一名协作成员' : '选择独立评审者'}
                  items={opts(workers.filter((m) => m.sid !== executor))}
                />
              </label>
            )}
            {review === 'check' && input('成功工具输出需包含', 'proof')}
            <details className="sat-extra">
              <Disclosure title="写入路径和优先级">写入路径和优先级</Disclosure>
              {input('声明写入路径 · 逗号分隔', 'files', '', false)}
              <label>
                优先级
                <input type="number" name="priority" min="-999" max="999" defaultValue="0" />
              </label>
            </details>
          </>
        )}
        {!!t?.tasks.length && taskList(task)}
        {(!t || !autoApproves(t)) && type === 'task' && check('创建并批准执行', 'flag', t?.mode === 'manual')}
      </>
    )
  else if (type === 'wait')
    body = (
      <>
        <label>
          唤醒
          <Choice
            label="唤醒"
            name="sid"
            required
            defaultValue={t?.leader}
            items={opts(roles.filter((x) => x.level !== 'read'))}
          />
        </label>
        {taskList()}
        {check('任一完成即唤醒', 'flag')}
        <label>
          超时分钟
          <input required name="minutes" type="number" defaultValue="30" min="1" max="1440" />
        </label>
      </>
    )
  else if (type === 'reject')
    body = (
      <>
        {staleReview && <p role="alert">交付已变化，请关闭此处并重新查看结果。</p>}
        {text(reviewVersion ? '修改意见 · v' + reviewVersion : '修改意见', 'text', '', true)}
      </>
    )
  else body = <p>{confirm[type]}</p>
  return (
    <form
      aria-label={name}
      className="sat-editor"
      data-form={type}
      onSubmit={(e) => {
        e.preventDefault()
        const missing = e.currentTarget.querySelector<HTMLButtonElement>('[data-missing]')
        if (missing) {
          missing.focus()
          missing.click()
          return
        }
        if (!busy && !(create && (loading || !models.length))) void submit(new FormData(e.currentTarget))
      }}
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          busy ||
          e.defaultPrevented ||
          !e.currentTarget.contains(e.target as Node)
        )
          return
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          e.currentTarget.requestSubmit()
        }
      }}
    >
      <div className="sat-line">
        <h3 tabIndex={-1}>{name}</h3>
        <button type="button" disabled={busy} onClick={() => close(false)}>
          取消
        </button>
      </div>
      <div className="sat-fields">
        {vacancy && (type === 'member' || type === 'spawn') && (
          <p>
            分配「{task?.title}」需协作权限。{workspace !== home ? '跨区默认只读，请明确选择协作。' : ''}
            前置任务完成且获批后将调用模型。
          </p>
        )}
        {body}
      </div>
      <div className="sat-submit">
        <button
          disabled={
            busy ||
            staleReview ||
            (!!vacancy && (type === 'member' || type === 'spawn') && level !== 'work') ||
            (create && (loading || !models.length))
          }
          className={['stop', 'disband', 'forget'].includes(type) ? 'danger main' : 'main'}
        >
          {busy ? '正在提交…' : (actionLabel[type] ?? '确认')}
        </button>
      </div>
    </form>
  )
}
