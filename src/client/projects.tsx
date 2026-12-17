import { useRef, useState } from 'react'
import type { Command, Snapshot } from '../shared/schema.ts'
import {
  blockedBy,
  memoryScopes,
  starters,
  templateStatus,
  usageOf,
  dependencyUsers,
  type Project,
  type ProjectAction,
  type ProjectNote,
} from '../shared/projects.ts'
import { Action } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'

type Props = {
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
  view.workspaces.map((w) => ({ id: w.id, label: w.title || w.path }))

export function Projects({ data, tid, mid, command, send }: Props) {
  const [tab, select] = useState<(typeof tabs)[number]>(mid ? '依赖' : '项目')
  const [busy, lock] = useState(false)
  const [notice, set] = useState({ error: false, text: '' })
  const guard = useRef(false)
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
        <div role={notice.error ? 'alert' : 'status'} className="sp-status">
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
        <small>
          项目可关联多个工作区。绑定主控后，新需求使用项目编号和简介，原有权限保持不变。
        </small>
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
                save(
                  { action: 'removeProject', revision: data.data.revision, id: p.id },
                  '项目已删除',
                )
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
function Memory({ data, save, tid, mid }: View) {
  const [scope, pick] = useState<ProjectNote['scope']>(mid ? 'mission' : 'team')
  const [target, select] = useState(mid || tid || '')
  const [editing, edit] = useState<string>()
  const [text, write] = useState('')
  const reset = () => {
    edit(undefined)
    write('')
  }
  const options =
    scope === 'mission' ? missions(data) : scope === 'project' ? projects(data) : teams(data)
  const notes =
    data.data.projects?.notes.filter((n) => n.scope === scope && n.target === target) ?? []
  const available = options.some((x) => x.id === target)
  return (
    <>
      <div className="sp-grid">
        <Choice
          label="记忆范围"
          value={scope}
          items={Object.entries(memoryScopes).map(([id, label]) => ({ id, label }))}
          onChange={(value) => {
            pick(value as ProjectNote['scope'])
            select(value === 'mission' ? (mid ?? '') : value === 'project' ? '' : (tid ?? ''))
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
      <small>{audience[scope]}。已进入会话的内容不会随删除而撤回。</small>
      {available && (
        <>
          <textarea
            maxLength={800}
            rows={3}
            value={text}
            aria-label="记忆内容"
            placeholder="写下需要长期遵守的约定或已确认的决策"
            onChange={(e) => write(e.target.value)}
          />
          <div className="sp-end">
            {editing && (
              <Action type="button" onClick={reset}>
                取消
              </Action>
            )}
            <Action
              type="button"
              className="main"
              disabled={!text.trim()}
              onClick={async () => {
                if (
                  await save({
                    action: 'note',
                    id: editing,
                    scope,
                    target,
                    text,
                    revision: data.data.revision,
                  })
                )
                  reset()
              }}
            >
              {editing ? '保存修改' : '添加记忆'}
            </Action>
          </div>
          {notes.map((n) => (
            <div className="sp-row" key={n.id}>
              <div className="sp-fill sp-note">
                {n.text}
                <small>{new Date(n.updated).toLocaleDateString()}</small>
              </div>
              <IconAction
                name="edit"
                label="编辑此条记忆"
                onClick={() => {
                  edit(n.id)
                  write(n.text)
                }}
              />
              <Remove
                label="此条记忆"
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
  const rows = [
    ['验收完成率', stats.total ? Math.round((stats.accepted * 100) / stats.total) + '%' : '—'],
    ['已验收 / 需求', stats.accepted + ' / ' + stats.total],
    ['平均验收耗时', duration(stats.averageMs)],
    ['累计待人处理', duration(stats.waitingMs)],
    ['执行失败 / 次数', stats.failed + ' / ' + stats.attempts],
    ['已记录 Token', stats.tokens.toLocaleString()],
  ]
  return (
    <>
      <div className="sp-grid">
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
        items={[{ id: '', label: '全部需求' }, ...missions(data, owner)]}
        value={id}
        onChange={select}
      />
      <dl>
        {rows.map(([k, v]) => (
          <div className="sp-row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <small>
        按需求创建时间筛选。耗时从创建算到终验，缺少时间记录的旧需求不计入平均值。待人时长从启用统计后累计。Token
        仅计步骤回执，不含主控聊天或未上报用量。
      </small>
    </>
  )
}

function Gallery(props: View) {
  const { data, save } = props
  const [using, select] = useState('')
  const [source, pick] = useState(props.tid ?? '')
  const [name, rename] = useState('')
  const { templates, revision } = data.data
  return (
    <>
      <strong>团队模板</strong>
      {templates.map((t) => {
        const recipe = Object.values(starters).find((x) => x.name === t.name)
        return (
          <div key={t.id} className="sp-stack">
            <div className="sp-row">
              <div className="sp-fill">
                <strong>{t.name}</strong>
                <small>{t.roles.map((r) => r.role).join(' · ')}</small>
                {recipe && (
                  <small>
                    {recipe.example} → {recipe.outcome}
                  </small>
                )}
              </div>
              <Action
                type="button"
                aria-expanded={using === t.id}
                title={'选择工作区和成员 · ' + t.name}
                onClick={() => select(using === t.id ? '' : t.id)}
              >
                {using === t.id ? '收起' : '使用'}
                <Glyph name="down" />
              </Action>
            </div>
            {using === t.id && <BindTemplate {...props} template={t} />}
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
              onClick={() =>
                void save(
                  { action: 'starter', key: key as keyof typeof starters, revision },
                  '已加入模板，请选择使用并绑定会话',
                )
              }
            />
          </div>
        ))}
      <strong>保存已有团队的分工</strong>
      <Choice
        label="模板来源"
        value={source}
        onChange={pick}
        placeholder="选择团队"
        items={teams(data)}
      />
      {source && (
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
            disabled={!name.trim()}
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
            保存模板
          </Action>
        </div>
      )}
    </>
  )
}

function BindTemplate({
  data,
  template,
  save,
}: View & { template: Snapshot['data']['templates'][number] }) {
  const [wid, choose] = useState('')
  const [slots, bind] = useState<string[]>([])
  const [name, rename] = useState(template.name)
  const reason = templateStatus(data, template, wid, slots)
  const sessions = data.sessions.filter((s) => !s.archived && !s.child && s.wid === wid)
  const ready = !reason && !!name.trim()
  return (
    <div className="sp-stack sp-edit">
      <input
        aria-label="新团队名称"
        maxLength={80}
        value={name}
        onChange={(e) => rename(e.target.value)}
      />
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
      {wid &&
        template.roles.map((role, i) => {
          const label =
            role.role +
            (i === template.leader ? ' · 主控' : '') +
            ' · ' +
            { manage: '管理', work: '协作', read: '只读', chat: '通信' }[role.level]
          return (
            <div key={i} className="sp-stack">
              <small>
                {label}
                {role.model ? ' · 参考模型 ' + role.model : ''}
              </small>
              <Choice
                label={label}
                placeholder="选择原生会话"
                value={slots[i] ?? ''}
                items={sessions.map((r) => ({
                  id: r.id,
                  provider: r.provider,
                  label: [r.title, r.model, r.id.slice(-6)].filter(Boolean).join(' · '),
                  disabled: slots.some((sid, j) => i !== j && sid === r.id),
                }))}
                onChange={(id) => bind(slots.map((x, j) => (i === j ? id : x)))}
              />
              {role.instructions && <small>{role.instructions}</small>}
            </div>
          )
        })}
      <small>{reason || '会话已就绪，沿用各自内核和模型。创建协作团队后不会自动派发。'}</small>
      <div className="sp-end">
        <Action
          type="button"
          className="main"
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
              choose('')
              bind([])
            }
          }}
        >
          确认建队
        </Action>
      </div>
    </div>
  )
}
