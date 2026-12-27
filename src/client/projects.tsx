import { useEffect, useId, useRef, useState } from 'react'
import { sessionPaused, type Command, type Snapshot } from '../shared/schema.ts'
import {
  blockedBy,
  memoryScopes,
  starters,
  templateStatus,
  usageOf,
  usageBreakdown,
  isEligibleSource,
  suggestedDecisions,
  looksSensitive,
  dependencyUsers,
  type Project,
  type ProjectAction,
  type ProjectNote,
} from '../shared/projects.ts'
import { Action, Disclosure } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'

type Props = {
  templates?: boolean
  data: Snapshot
  send: (q: ProjectAction) => Promise<void>
  command: (q: Command) => Promise<void>
  tid?: string
  mid?: string
}
type Update = ProjectAction | ((Command & { action: 'team' }) | (Command & { action: 'template' }))
type View = Omit<Props, 'send' | 'command'> & {
  save: (q: Update, notice?: string) => Promise<boolean>
}
type Item = { id: string; label: string }
const tabs = ['项目', '依赖', '记忆', '用量', '模板'] as const
const tabHints = {
  项目: '管理项目、工作区和默认主控',
  依赖: '安排前置需求与项目归属',
  记忆: '查看约定，核对并采纳记忆建议',
  用量: '查看验收进度、耗时与 Token 用量',
  模板: '为团队选择模板，或保存已有分工',
}
const teams = (view: Snapshot) =>
  view.data.teams.map((t) => ({
    id: t.id,
    botAvatar: t.bot?.avatar ?? '',
    label: t.name + (t.bot ? ' · @' + t.bot.handle : ''),
  }))
const projects = (view: Snapshot) =>
  (view.data.projects?.items ?? []).map((p) => ({ id: p.id, label: p.prefix + ' · ' + p.name }))
const missions = (view: Snapshot, tid?: string) =>
  view.data.teams
    .filter((t) => !tid || t.id === tid)
    .flatMap((t) =>
      (t.missions ?? []).map((m) => ({
        id: m.id,
        label: [m.code, m.title, t.name].filter(Boolean).join(' · '),
        at: m.created,
      })),
    )
    .sort((a, b) => b.at - a.at)
const workspaces = (view: Snapshot) =>
  view.workspaces.map((w) => ({
    id: w.id,
    label: w.title === 'default-workspace' ? '默认工作区' : w.title || w.path,
  }))

export function Projects({ data, tid, mid, command, send, templates }: Props) {
  const [tab, select] = useState<(typeof tabs)[number]>(mid ? '依赖' : templates ? '模板' : '项目')
  const [busy, lock] = useState(false)
  const [notice, set] = useState({ error: false, text: '' })
  const guard = useRef(false)
  const feedback = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (notice.error) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [notice])
  async function save(q: Update, text = '已保存') {
    if (guard.current) return false
    guard.current = true
    lock(true)
    set({ error: false, text: '' })
    try {
      if (q.action === 'team' || q.action === 'template') await command(q)
      else await send(q)
      set({ error: false, text })
      return true
    } catch (e) {
      set({ error: true, text: e instanceof Error ? e.message : '操作失败，请刷新后重试' })
      return false
    } finally {
      lock(false)
      guard.current = false
    }
  }
  const props = { data, tid, mid, save }
  return (
    <div className="sat-projects">
      <div className="sp-nav" role="group" aria-label="管理项目与团队">
        {tabs.map((name) => (
          <Action
            key={name}
            type="button"
            title={tabHints[name]}
            aria-pressed={tab === name}
            disabled={busy}
            onClick={() => {
              select(name)
              set({ error: false, text: '' })
            }}
          >
            {name}
          </Action>
        ))}
      </div>
      {(busy || notice.text) && (
        <div ref={feedback} role={notice.error ? 'alert' : 'status'} className="sp-status">
          <Glyph name={busy ? 'running' : notice.error ? 'failed' : 'check'} solid={!busy && !notice.error} />
          {busy ? '保存中…' : notice.text}
        </div>
      )}
      <fieldset disabled={busy} aria-busy={busy}>
        {tab === '项目' && <ProjectList {...props} />}
        {tab === '依赖' && <Dependencies {...props} />}
        {tab === '记忆' && <Memory {...props} />}
        {tab === '模板' && <Gallery {...props} />}
        {tab === '用量' && <Usage {...props} />}
      </fieldset>
    </div>
  )
}

function Remove({ label, action }: { label: string; action: () => Promise<boolean> }) {
  const [armed, arm] = useState(false)
  const hint = armed ? '再次点击确认删除，无法撤销 · ' + label : '删除 · ' + label
  return (
    <Action
      type="button"
      className={'sat-icon' + (armed ? ' danger' : '')}
      title={hint}
      aria-label={hint}
      onBlur={() => arm(false)}
      onKeyDown={(e) => {
        if (armed && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          arm(false)
        }
      }}
      onClick={() => {
        if (armed) void action()
        arm(!armed)
      }}
    >
      <Glyph name={armed ? 'check' : 'remove'} solid={armed} />
    </Action>
  )
}

function Multi({
  label,
  items,
  selected,
  change,
}: {
  label: string
  items: Item[]
  selected: string[]
  change: (ids: string[]) => void
}) {
  const available = items.filter((item) => !selected.includes(item.id))
  return (
    <div className="sp-stack">
      <Choice
        label={label}
        value=""
        items={available}
        placeholder={available.length ? label : '暂无更多可选项'}
        onChange={(id) => change([...selected, id])}
      />
      {!!selected.length && (
        <div className="sp-line">
          {selected.map((id) => {
            const title = items.find((x) => x.id === id)?.label ?? '失效的关联'
            return (
              <Action
                key={id}
                type="button"
                className="sp-chip"
                title={'移除关联 · ' + title}
                aria-label={'移除关联 · ' + title}
                onClick={() => change(selected.filter((x) => x !== id))}
              >
                <span>{title}</span>
                <Glyph name="close" />
              </Action>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ProjectList(props: View) {
  const { data, save } = props
  const [editing, edit] = useState<string>()
  const rows = data.data.projects?.items ?? []
  return (
    <>
      <div className="sp-line">
        <strong>业务项目</strong>
        <IconAction label="新建项目" name="plus" onClick={() => edit('')} />
      </div>
      {!rows.length && !editing && (
        <small>项目可关联多个工作区。绑定主控后，新需求使用项目编号和简介，原有权限保持不变。</small>
      )}
      {editing === '' && <ProjectForm {...props} close={() => edit(undefined)} />}
      {rows.map((p) =>
        editing === p.id ? (
          <ProjectForm key={p.id} {...props} item={p} close={() => edit(undefined)} />
        ) : (
          <div className="sp-row" key={p.id}>
            <div className="sp-fill">
              <strong>
                {p.prefix} · {p.name}
              </strong>
              <small>
                {p.workspaces.length} 个工作区 · {p.teams.length} 个默认主控
              </small>
            </div>
            <IconAction name="edit" label={'编辑 · ' + p.name} onClick={() => edit(p.id)} />
            <Remove
              label={p.name}
              action={() =>
                save({ action: 'removeProject', revision: data.data.revision, id: p.id }, '项目已删除')
              }
            />
          </div>
        ),
      )}
    </>
  )
}

function ProjectForm({ data, item, save, close }: View & { item?: Project; close: () => void }) {
  const [wids, work] = useState(item?.workspaces ?? [])
  const [tids, bind] = useState(item?.teams ?? [])
  return (
    <form
      className="sp-stack sp-edit"
      onSubmit={async (e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        if (
          await save({
            action: 'project',
            revision: data.data.revision,
            id: item?.id,
            name: String(f.get('name')),
            prefix: String(f.get('prefix')).toUpperCase(),
            description: String(f.get('description')),
            workspaces: wids,
            teams: tids,
          })
        )
          close()
      }}
    >
      <div className="sp-line">
        <input
          className="sp-fill"
          name="name"
          required
          maxLength={80}
          aria-label="项目名称"
          placeholder="项目名称"
          defaultValue={item?.name}
        />
        <input
          name="prefix"
          required
          minLength={2}
          maxLength={8}
          aria-label="编号前缀"
          placeholder="前缀 PAY"
          className="sp-prefix"
          pattern="[A-Za-z][A-Za-z0-9]{1,7}"
          readOnly={!!item}
          defaultValue={item?.prefix}
        />
      </div>
      <small>前缀以字母开头，共 2–8 位字母或数字，保存后固定。</small>
      <textarea
        name="description"
        rows={2}
        maxLength={600}
        aria-label="项目简介"
        placeholder="项目简介，供关联需求规划与执行时参考"
        defaultValue={item?.description}
      />
      <Multi items={workspaces(data)} selected={wids} change={work} label="关联工作区" />
      <Multi items={teams(data)} selected={tids} change={bind} label="指定默认使用此项目的主控" />
      <div className="sp-end">
        <Action type="button" onClick={close}>
          取消
        </Action>
        <Action className="main" type="submit">
          保存项目
        </Action>
      </div>
    </form>
  )
}

function Dependencies(props: View) {
  const [id, select] = useState(props.mid ?? '')
  const options = missions(props.data)
  return (
    <>
      <Choice
        label="选择后续需求"
        placeholder={options.length ? '选择要安排的需求' : '暂无需求'}
        value={id}
        onChange={select}
        items={options}
      />
      {id && <Plan key={id} {...props} mid={id} />}
    </>
  )
}
function Plan({ data: view, mid, save }: View & { mid: string }) {
  const s = view.data
  const team = s.teams.find((t) => t.missions?.some((m) => m.id === mid))
  const root = team?.missions?.find((m) => m.id === mid)
  const [project, move] = useState(root?.project ?? '')
  const [after, set] = useState(s.projects?.links.find((l) => l.mid === mid)?.after ?? [])
  if (!root || !team) return <small>需求已移除</small>
  const options = missions(view).filter((m) => m.id !== mid)
  const reason = blockedBy(s, mid)
  const dependents = new Set(dependencyUsers(s, mid))
  const locked =
    s.jobs.some((j) => j.mid === mid && j.phase === 'sent') ||
    team.tasks.some((a) => a.mission === mid && ['running', 'waiting', 'unknown'].includes(a.phase))
  return (
    <>
      <small>{reason || '前置需求通过终验后才会放行。修改项目归属会保留原编号。'}</small>
      <Choice
        value={project}
        label="所属项目"
        onChange={move}
        items={[{ id: '', label: '不归属项目' }, ...projects(view)]}
      />
      {after.map((dep) => (
        <div key={dep.mid} className="sp-stack sp-edit">
          <div className="sp-line">
            <strong className="sp-fill">
              {options.find((m) => m.id === dep.mid)?.label ?? '失效的前置项'}
            </strong>
            <IconAction
              name="close"
              label="移除此项前置要求"
              onClick={() => set(after.filter((x) => x.mid !== dep.mid))}
            />
          </div>
          <textarea
            rows={2}
            value={dep.summary}
            maxLength={300}
            aria-label="授权共享的摘要"
            placeholder="仅等待验收。需要向后续团队共享摘要时，在此填写。"
            onChange={(e) =>
              set(after.map((x) => (x.mid === dep.mid ? { ...x, summary: e.target.value } : x)))
            }
          />
        </div>
      ))}
      {after.length < 8 && (
        <Choice
          label="添加前置需求"
          placeholder="添加前置需求"
          value=""
          items={options.filter((m) => !after.some((d) => d.mid === m.id))}
          onChange={(id) => set([...after, { mid: id, summary: '' }])}
        />
      )}
      {!!dependents.size && (
        <small>
          等待本需求验收 ·{' '}
          {options
            .filter((m) => dependents.has(m.id))
            .map((m) => m.label)
            .join('、')}
        </small>
      )}
      {locked && <small>执行中或结果待核对，暂时不能修改。</small>}
      <div className="sp-end">
        <Action
          type="button"
          className="main"
          disabled={locked}
          onClick={() =>
            void save({
              action: 'organize',
              revision: s.revision,
              mid,
              project: project || undefined,
              after,
            })
          }
        >
          保存安排
        </Action>
      </div>
    </>
  )
}

const audience = {
  bot: '仅用于该主控的规划',
  team: '该团队的主控和执行成员可见',
  project: '关联此项目的需求可见，可能涉及多个团队',
  mission: '仅该需求的规划和执行成员可见',
}
const deliveryLabel = (version: number) => (version ? 'v' + version : '历史版本')
function Memory({ data, save, tid, mid }: View) {
  const [scope, pick] = useState<ProjectNote['scope']>(mid ? 'mission' : 'team')
  const defaultTeam = tid || (data.data.teams.length === 1 ? data.data.teams[0]!.id : '')
  const [target, select] = useState(mid || defaultTeam)
  const [candidate, setCandidate] = useState<ReturnType<typeof suggestedDecisions>[number]>()
  const [days, setDays] = useState<0 | 7 | 30 | 90>(30)
  const suggestions = suggestedDecisions(data.data, scope, target)
  const [editing, edit] = useState<string>()
  const [text, write] = useState('')
  const editor = useRef<HTMLTextAreaElement>(null)
  const help = useId()
  const focus = () =>
    requestAnimationFrame(() => {
      editor.current?.focus({ preventScroll: true })
      editor.current?.scrollIntoView({ block: 'nearest' })
    })
  const reset = () => {
    edit(undefined)
    setCandidate(undefined)
    setDays(30)
    write('')
  }
  const options = scope === 'mission' ? missions(data) : scope === 'project' ? projects(data) : teams(data)
  const notes = data.data.projects?.notes.filter((n) => n.scope === scope && n.target === target) ?? []
  const available = options.some((x) => x.id === target)
  const filled = notes.reduce((n, item) => n + (item.id === editing ? 0 : item.text.length), 0)
  const remaining = Math.min(800, 1600 - filled)
  const blocked =
    candidate && !suggestions.some((s) => s.mid === candidate.mid && s.version === candidate.version)
      ? '建议或验收版本已变化，请重新选择。'
      : editing && !notes.some((n) => n.id === editing)
        ? '这条记忆已移除，请取消编辑。'
        : candidate && looksSensitive(text)
          ? '请先移除敏感配置，再确认采纳。'
          : !editing && notes.length >= 12
            ? '此范围已存满 12 条记忆，请合并或删除后再添加。'
            : text.trim().length > remaining
              ? '此范围的记忆总计最多 1600 字，请精简内容。'
              : ''
  return (
    <>
      <div className="sp-grid">
        <Choice
          label="记忆范围"
          value={scope}
          items={Object.entries(memoryScopes).map(([id, label]) => ({ id, label }))}
          onChange={(value) => {
            pick(value as ProjectNote['scope'])
            select(value === 'mission' ? (mid ?? '') : value === 'project' ? '' : defaultTeam)
            reset()
          }}
        />
        <Choice
          label={'选择' + memoryScopes[scope]}
          value={target}
          placeholder={'选择' + memoryScopes[scope]}
          items={options}
          onChange={(v) => {
            select(v)
            reset()
          }}
        />
      </div>
      <small id={help}>{audience[scope]}。已进入会话的内容不会随删除而撤回。</small>
      {!available && (
        <small className="sp-empty">
          {options.length ? '请选择要查看的' + memoryScopes[scope] : '暂无可用的' + memoryScopes[scope]}
        </small>
      )}
      {available && (
        <>
          {!candidate && !editing && !text && suggestions.length > 0 && (
            <details className="sp-suggestions">
              <Disclosure title="从已验收的需求核对约定">
                <Glyph name="plan" />
                记忆建议 <small>{suggestions.length}</small>
                <Glyph name="down" />
              </Disclosure>
              <div className="sp-candidates">
                {suggestions.map((item) => (
                  <div key={item.mid} className="sp-row">
                    <div className="sp-fill">
                      <small>
                        {item.code} · 已验收 · {deliveryLabel(item.version)}
                      </small>
                      <span className="sp-preview">{item.text}</span>
                    </div>
                    <Action
                      type="button"
                      title={'核对并编辑 ' + item.code + ' 的约定'}
                      aria-label={'查看建议 · ' + item.code}
                      onClick={() => {
                        setCandidate(item)
                        setDays(30)
                        write(item.text)
                        focus()
                      }}
                    >
                      查看
                      <Glyph name="arrow" />
                    </Action>
                  </div>
                ))}
              </div>
            </details>
          )}
          {candidate && (
            <div className="sp-line sp-candidate">
              <small className="sp-fill">
                来自 {candidate.code} · {deliveryLabel(candidate.version)} · 确认后写入{memoryScopes[scope]}
                记忆
              </small>
              <Choice
                label="记忆有效期"
                value={String(days)}
                items={[7, 30, 90, 0].map((v) => ({
                  id: String(v),
                  label: v ? '有效期 ' + v + ' 天' : '长期有效',
                }))}
                onChange={(v) => setDays(Number(v) as 0 | 7 | 30 | 90)}
              />
            </div>
          )}
          <textarea
            ref={editor}
            maxLength={800}
            rows={3}
            value={text}
            aria-label="记忆内容"
            aria-describedby={help}
            aria-invalid={!!blocked}
            placeholder="写下需要长期遵守的约定或已确认的决策"
            onChange={(e) => write(e.target.value)}
          />
          {blocked && <small role="alert">{blocked}</small>}
          <div className="sp-end">
            <small className="sp-fill sp-counter">
              {text.trim().length} / {remaining} 字
            </small>
            {(editing || candidate) && (
              <Action type="button" onClick={reset} title="放弃当前编辑，保留原有记忆">
                取消
              </Action>
            )}
            <Action
              type="button"
              className="main"
              disabled={!text.trim() || !!blocked}
              title={
                (candidate ? '确认将建议写入' : editing ? '保存修改到' : '添加约定到') +
                memoryScopes[scope] +
                '记忆'
              }
              onClick={async () => {
                if (
                  await save(
                    candidate
                      ? {
                          action: 'adopt',
                          mid: candidate.mid,
                          version: candidate.version,
                          scope,
                          target,
                          text,
                          days,
                          revision: data.data.revision,
                        }
                      : {
                          action: 'note',
                          id: editing,
                          scope,
                          target,
                          text,
                          revision: data.data.revision,
                        },
                    candidate ? '已采纳，可在下方撤销' : editing ? '记忆已更新' : '记忆已添加',
                  )
                )
                  reset()
              }}
            >
              <Glyph name={editing || candidate ? 'check' : 'plus'} />
              {candidate ? '确认采纳' : editing ? '保存修改' : '添加记忆'}
            </Action>
          </div>
          {!!notes.length && (
            <strong className="sp-section">
              已保存 <small>{notes.length}</small>
            </strong>
          )}
          {notes.map((n, i) => (
            <div className="sp-row sp-note-row" key={n.id}>
              <div className="sp-fill sp-note">
                {n.text}
                <small>
                  {[
                    n.source ? n.source.code + ' · ' + deliveryLabel(n.source.version) : '',
                    new Date(n.updated).toLocaleDateString(),
                    n.expires
                      ? n.expires <= Date.now()
                        ? '已过期'
                        : new Date(n.expires).toLocaleDateString() + ' 到期'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </div>
              <div className="sp-note-actions">
                {n.source && n.updated === n.source.adopted && (
                  <IconAction
                    name="back"
                    label={'撤销采纳 · ' + n.source.code}
                    onClick={async () => {
                      if (
                        (await save(
                          {
                            action: 'undoAdoption',
                            revision: data.data.revision,
                            id: n.id,
                            adopted: n.updated,
                          },
                          '已撤销采纳',
                        )) &&
                        editing === n.id
                      )
                        reset()
                    }}
                  />
                )}
                <IconAction
                  name="edit"
                  label={'编辑第 ' + (i + 1) + ' 条记忆'}
                  onClick={() => {
                    setCandidate(undefined)
                    edit(n.id)
                    write(n.text)
                    focus()
                  }}
                />
                <Remove
                  label={'第 ' + (i + 1) + ' 条记忆'}
                  action={async () => {
                    const done = await save(
                      { action: 'forgetNote', revision: data.data.revision, id: n.id },
                      '记忆已删除',
                    )
                    if (done && editing === n.id) reset()
                    return done
                  }}
                />
              </div>
            </div>
          ))}
        </>
      )}
    </>
  )
}

const duration = (ms?: number) =>
  ms === undefined
    ? '—'
    : ms < 60000
      ? Math.round(ms / 1000) + ' 秒'
      : ms < 3600000
        ? Math.round(ms / 60000) + ' 分钟'
        : (ms / 3600000).toFixed(1) + ' 小时'
function Usage({ data, tid, mid }: View) {
  const [owner, pick] = useState(tid ?? '')
  const [id, select] = useState(mid ?? '')
  const [days, period] = useState('0')
  const since = days === '0' ? 0 : Date.now() - Number(days) * 86400000
  const stats = usageOf(data.data, owner, id, since)
  const breakdown = usageBreakdown(data.data, owner, id, since)
  const total = stats.tokens + breakdown.planTokens
  const rows = [
    ['验收完成率', stats.total ? Math.round((stats.accepted * 100) / stats.total) + '%' : '—'],
    ['已验收 / 总需求', stats.accepted + ' / ' + stats.total],
    ['已记录 Token', total ? total.toLocaleString() : '—'],
    ['平均验收耗时', duration(stats.averageMs)],
    ['累计等待处理', duration(stats.waitingMs)],
    ['失败 / 总执行次数', stats.failed + ' / ' + stats.attempts],
  ]
  const stages = [
    ['规划与诊断', breakdown.plans, breakdown.planTokens],
    ['首次执行', stats.attempts - breakdown.reworked, breakdown.first],
    ['重试与返工', breakdown.reworked, breakdown.rework],
  ] as const
  const selected = missions(data, owner)
  return (
    <>
      <div className="sp-grid sp-period">
        <Choice
          label="按主控筛选"
          items={[{ id: '', label: '全部主控' }, ...teams(data)]}
          value={owner}
          onChange={(v) => {
            pick(v)
            select('')
          }}
        />
        <Choice
          label="按创建时间筛选"
          items={[
            { id: '0', label: '全部时间' },
            { id: '7', label: '近 7 天' },
            { id: '30', label: '近 30 天' },
          ]}
          value={days}
          onChange={period}
        />
      </div>
      <Choice
        label="按需求筛选"
        items={[{ id: '', label: '全部需求' }, ...selected]}
        value={id}
        onChange={select}
      />
      {!stats.total ? (
        <div role="status" className="sp-empty">
          {id && selected.some((m) => m.id === id && m.at < since)
            ? '该需求的创建时间早于筛选范围。'
            : '当前筛选范围内暂无需求。'}
          {!!(owner || id || days !== '0') && (
            <Action
              type="button"
              title="查看全部主控与所有时间的用量"
              onClick={() => {
                pick('')
                select('')
                period('0')
              }}
            >
              <Glyph name="refresh" />
              清除筛选
            </Action>
          )}
        </div>
      ) : (
        <>
          <dl className="sp-stats" aria-label="需求用量与验收统计">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <details className="sp-suggestions">
            <Disclosure title="规划、首次执行和返工用量">
              <Glyph name="horizontal" />
              用量明细 <small>Token</small>
              <Glyph name="down" />
            </Disclosure>
            {stages.map(([label, count, value]) => (
              <div className="sp-usage" key={label}>
                <span>
                  {label}
                  <small>{count} 次</small>
                </span>
                <progress
                  max={total || 1}
                  value={value}
                  aria-label={label + '的已记录 Token 占比'}
                  aria-valuetext={total ? Math.round((value / total) * 100) + '%' : '没有已上报用量'}
                />
                <span>{value ? value.toLocaleString() : '—'}</span>
              </div>
            ))}
            {!!breakdown.unknown && (
              <small className="sp-missing">
                {breakdown.unknown} 次调用未上报用量，合计仅包含已记录的 Token。
              </small>
            )}
          </details>
          <small>按需求创建时间统计，不含普通聊天。未上报用量显示为 —，不折算费用。</small>
        </>
      )}
    </>
  )
}

function Gallery(props: View) {
  const { data, save } = props
  const [using, select] = useState('')
  const [source, pick] = useState(props.tid ?? '')
  const [name, rename] = useState('')
  const { templates, revision } = data.data
  const [added, setAdded] = useState('')
  // Save returns before React necessarily commits the refreshed snapshot.
  // A starter supplies only the recipe. Never restore a previous seat mapping.
  useEffect(() => {
    if (!added) return
    const row = templates.find((t) => t.name === added)
    if (row) {
      select(row.id)
      setAdded('')
    }
  }, [templates, added])
  return (
    <>
      <strong className="sp-section">团队模板</strong>
      {templates.map((t) => {
        const recipe = Object.values(starters).find((x) => x.name === t.name)
        return (
          <div key={t.id} className="sp-stack sp-template">
            <div className="sp-row">
              <div className="sp-fill">
                <strong>{t.name}</strong>
                <small>{t.roles.map((r) => r.role).join(' · ')}</small>
                {t.recipe && (
                  <small>
                    {t.recipe.code} · {t.recipe.outcome}
                  </small>
                )}
                {!t.recipe && recipe && (
                  <small>
                    {recipe.example} → {recipe.outcome}
                  </small>
                )}
              </div>
              <Action
                type="button"
                aria-expanded={using === t.id}
                title={(using === t.id ? '收起并清除本次绑定 · ' : '选择工作区和成员 · ') + t.name}
                onClick={() => {
                  setAdded('')
                  select(using === t.id ? '' : t.id)
                }}
              >
                {using === t.id ? '收起' : '使用'}
                <Glyph name="down" />
              </Action>
            </div>
            {using === t.id && <BindTemplate {...props} template={t} close={() => select('')} />}
          </div>
        )
      })}
      {Object.entries(starters)
        .filter(([, recipe]) => !templates.some((t) => t.name === recipe.name))
        .map(([key, recipe]) => (
          <div className="sp-row" key={key}>
            <div className="sp-fill">
              <strong>{recipe.name}</strong>
              <small>{recipe.roles.join(' · ')}</small>
              <small>
                {recipe.example} → {recipe.outcome}
              </small>
            </div>
            <IconAction
              name="plus"
              label={'添加模板 · ' + recipe.name}
              onClick={async () => {
                if (
                  await save(
                    { action: 'starter', key: key as keyof typeof starters, revision },
                    '已添加「' + recipe.name + '」，请为各角色选择会话',
                  )
                )
                  setAdded(recipe.name)
              }}
            />
          </div>
        ))}
      <Recipe {...props} />
      {!!data.data.teams.length && (
        <details className="sp-suggestions">
          <Disclosure title="将已有团队的角色和分工保存为模板">
            <Glyph name="成员" />
            保存已有团队的分工
            <Glyph name="down" />
          </Disclosure>
          <div className="sp-stack">
            <Choice
              label="模板来源"
              value={source}
              onChange={pick}
              placeholder="选择团队"
              items={teams(data)}
            />
            {source && data.data.teams.some((t) => t.id === source) && (
              <div className="sp-line">
                <input
                  className="sp-fill"
                  aria-label="模板名称"
                  placeholder="模板名称"
                  maxLength={80}
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                />
                <Action
                  type="button"
                  title="保存此团队的角色与分工，使用时重新选择会话"
                  disabled={!name.trim() || looksSensitive(name)}
                  onClick={async () => {
                    if (
                      await save(
                        { action: 'template', team: source, title: name.trim(), revision },
                        '已保存模板',
                      )
                    )
                      rename('')
                  }}
                >
                  <Glyph name="bookmark" />
                  保存模板
                </Action>
              </div>
            )}
            {looksSensitive(name) && <small role="alert">请移除模板名称中的敏感配置。</small>}
          </div>
        </details>
      )}
    </>
  )
}

function Recipe({ data, save, tid }: View) {
  const [source, pick] = useState('')
  const [name, rename] = useState('')
  const [outcome, describe] = useState('')
  const all = data.data.teams
    .filter((t) => !tid || t.id === tid)
    .flatMap((t) =>
      (t.missions ?? [])
        .filter((m) => isEligibleSource(t, m, 'team', t.id, m.deliveryVersion ?? 0))
        .map((m) => ({ t, m })),
    )
  const item = all.find((x) => x.m.id === source)
  if (!all.length) return null
  return (
    <details className="sp-suggestions">
      <Disclosure title="从已验收的需求保存分工与验收目标">
        <Glyph name="审批" />
        从已验收需求保存模板 <Glyph name="down" />
      </Disclosure>
      <div className="sp-stack">
        <Choice
          label="已验收需求"
          placeholder="选择需求"
          value={source}
          items={all.map(({ m }) => ({
            id: m.id,
            label: m.code + ' · ' + m.title + ' · ' + deliveryLabel(m.deliveryVersion ?? 0),
          }))}
          onChange={(v) => {
            pick(v)
            rename('')
            describe('')
          }}
        />
        {item && (
          <>
            <div className="sp-line">
              {item.t.members
                .filter(
                  (r) =>
                    r.sid === item.t.leader ||
                    item.t.tasks.some((a) => a.mission === source && a.sid === r.sid),
                )
                .map((r) => (
                  <span className="sp-role" key={r.sid}>
                    {r.role}
                  </span>
                ))}
            </div>
            <input
              aria-label="新模板名称"
              placeholder="模板名称"
              maxLength={80}
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <textarea
              aria-label="验收目标"
              placeholder="后续每次执行都要满足的条件"
              maxLength={240}
              value={outcome}
              onChange={(e) => describe(e.target.value)}
            />
            <small>仅保存参与角色和此次填写的验收目标。使用时重新选择会话，确认权限。</small>
            {(looksSensitive(name) || looksSensitive(outcome)) && <small role="alert">请移除敏感配置</small>}
            <div className="sp-end">
              <Action
                type="button"
                className="main"
                title="仅保存参与角色和验收目标"
                disabled={!name.trim() || !outcome.trim() || looksSensitive(name) || looksSensitive(outcome)}
                onClick={async () => {
                  if (
                    await save(
                      {
                        action: 'recipe',
                        mid: source,
                        name,
                        outcome,
                        version: item.m.deliveryVersion ?? 0,
                        revision: data.data.revision,
                      },
                      '已保存分工与验收目标',
                    )
                  ) {
                    pick('')
                    rename('')
                    describe('')
                  }
                }}
              >
                <Glyph name="bookmark" />
                保存模板
              </Action>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
function BindTemplate({
  data,
  template,
  save,
  close,
}: View & { template: Snapshot['data']['templates'][number]; close: () => void }) {
  const [wid, choose] = useState(() => (data.workspaces.length === 1 ? data.workspaces[0]!.id : ''))
  const [slots, bind] = useState<string[]>(() => template.roles.map(() => ''))
  const [name, rename] = useState(template.name)
  const pane = useRef<HTMLDivElement>(null)
  const info = useId()
  useEffect(() => {
    pane.current?.focus({ preventScroll: true })
    pane.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const workspace = data.workspaces.find((w) => w.id === wid)
  const sessions = data.sessions
    .filter((s) => !s.archived && !s.child && s.wid === wid)
    .map((s) => ({
      ...s,
      reason:
        s.unavailable ||
        (s.running ? '执行中' : s.pending ? '等待答复' : sessionPaused(data.data, s.id) ? '已暂缓' : ''),
    }))
  const missing = template.roles.length - sessions.filter((s) => !s.reason).length
  const check = templateStatus(data, template, wid, slots)
  const reason = !workspace
    ? wid
      ? '工作区已失效，请重新选择'
      : check
    : missing > 0 && (check.startsWith('此工作区还缺') || check === '为每个角色选择会话')
      ? '还需 ' + missing + ' 个空闲会话。请在此工作区新建会话，或等待现有会话空闲。'
      : check
  const ready = !reason && !!name.trim() && !looksSensitive(name)
  return (
    <div
      className="sp-stack sp-edit sp-bind"
      role="group"
      tabIndex={-1}
      ref={pane}
      aria-label={'配置模板 · ' + template.name}
    >
      <div className="sp-grid">
        <input aria-label="新团队名称" maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
        <Choice
          label="新团队所在工作区"
          placeholder="选择工作区"
          items={workspaces(data)}
          value={wid}
          onChange={(v) => {
            choose(v)
            bind(template.roles.map(() => ''))
          }}
        />
      </div>
      {looksSensitive(name) && <small role="alert">请移除团队名称中的敏感配置。</small>}
      {workspace &&
        template.roles.map((role, i) => {
          const label =
            role.role +
            (i === template.leader && role.role !== '主控' ? ' · 主控' : '') +
            ' · ' +
            { manage: '管理', work: '协作', read: '只读', chat: '通信' }[role.level]
          return (
            <div key={i} className="sp-seat">
              <div>
                <strong>{label}</strong>
                {role.model && <small>参考模型 · {role.model}</small>}
              </div>
              <Choice
                label={label}
                placeholder={slots[i] ? '会话已失效，请重新选择' : '选择原生会话'}
                value={slots[i] ?? ''}
                items={sessions.map((r) => {
                  const busy = slots.some((sid, j) => i !== j && sid === r.id)
                  return {
                    id: r.id,
                    provider: r.provider || 'dsh',
                    engine: r.engine,
                    label: [r.title, r.model, r.id.slice(-6)].filter(Boolean).join(' · '),
                    disabled: !!r.reason || busy,
                    detail: r.reason || (busy ? '已分配给其他角色' : undefined),
                  }
                })}
                onChange={(id) => bind(slots.map((x, j) => (i === j ? id : x)))}
              />
              {slots[i] && (
                <IconAction
                  label={'清除会话绑定 · ' + role.role}
                  name="close"
                  onClick={() => bind(slots.map((x, j) => (i === j ? '' : x)))}
                />
              )}
              {role.instructions && <small>{role.instructions}</small>}
            </div>
          )
        })}
      <small role="status" id={info}>
        {reason || '确认后按上列权限建队，沿用各会话内核和模型，暂不派发任务。'}
      </small>
      <div className="sp-end">
        <small className="sp-fill sp-counter">
          已选择 {slots.filter(Boolean).length} / {template.roles.length} 个会话
        </small>
        <Action
          type="button"
          className="main"
          title="按上述角色和权限创建团队，暂不派发任务"
          aria-describedby={info}
          disabled={!ready}
          onClick={async () => {
            if (
              await save(
                {
                  action: 'team',
                  title: name.trim(),
                  workspace: wid,
                  template: template.id,
                  deps: slots,
                  mode: 'plan',
                  revision: data.data.revision,
                },
                '团队已创建，可在总览查看主控',
              )
            ) {
              close()
            }
          }}
        >
          <Glyph name="check" />
          确认建队
        </Action>
      </div>
    </div>
  )
}
