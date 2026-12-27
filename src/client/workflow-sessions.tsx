import { useEffect, useState } from 'react'
import type { TeamRemote } from '../shared/remote.ts'
import { engine } from '../shared/schema.ts'
import { emptyWorkflows, type QueuedItem } from '../shared/workflow.ts'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { Choice } from './choice.tsx'
import { AgentIcon } from './icons.tsx'
import { taskState } from './presentation.ts'
import {
  Confirm,
  localTime,
  roots,
  sessionOption,
  stamp,
  teamTarget,
  workspace,
  type Data,
  type Run,
} from './workflow-common.tsx'

export function Sessions({ view, run, open, inspect }: Data & { inspect: (id: string) => void }) {
  const [query, search] = useState('')
  const [filter, select] = useState('*')
  const [expanded, expand] = useState('')
  const [limit, show] = useState(30)
  const { groups, holds } = view.data.workflows ?? emptyWorkflows()
  const labels = new Map(groups.map((g) => [g.sid, g.name]))
  const options = Array.from(new Set(labels.values()))
    .sort()
    .map((name) => ({ id: 'group:' + name, label: name }))
  const rows = roots(view)
    .filter((r) => {
      const group = labels.get(r.id)
      if (filter === 'held' && !holds.some((h) => h.sid === r.id) && !view.data.paused.includes(r.id))
        return false
      if (filter.startsWith('group:') && filter !== 'group:' + group) return false
      return [r.title, workspace(view, r.wid), r.model, r.provider, group]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim())
    })
    .sort((a, b) => (labels.get(a.id) ?? '').localeCompare(labels.get(b.id) ?? ''))
  return (
    <>
      <div className="sat-wf-grid">
        <input
          type="search"
          aria-label="查找会话"
          value={query}
          placeholder="查找会话、分组、目录或模型"
          onChange={(e) => {
            search(e.target.value)
            show(30)
          }}
        />
        <Choice
          label="筛选会话"
          value={filter}
          onChange={(id) => {
            select(id)
            show(30)
          }}
          items={[{ id: '*', label: '全部分组' }, { id: 'held', label: '已暂缓或暂停' }, ...options]}
        />
      </div>
      <small>分组保留原工作区。暂缓仅影响团队派发，不中断当前回合。</small>
      {!rows.length && <p>暂无符合条件的会话。</p>}
      {rows.slice(0, limit).map((r) => {
        const group = labels.get(r.id)
        const paused = view.data.paused.includes(r.id)
        const waiting = holds.filter((h) => h.sid === r.id)
        const show = expanded === r.id
        return (
          <div className="sat-wf-entry" key={r.id}>
            <div className="sat-wf-row">
              <AgentIcon agent={r.engine ?? engine(r.provider)} />
              <div className="sat-wf-fill">
                <Action className="sat-wf-name" title={'打开会话 · ' + r.title} onClick={() => open(r.id)}>
                  {r.title}
                </Action>
                <small>
                  {workspace(view, r.wid)}
                  {group ? ' · ' + group : ''}
                </small>
              </div>
              {paused && <span className="sat-wf-tag">暂停</span>}
              {!!waiting.length && (
                <span className="sat-wf-tag">
                  {waiting.some((h) => h.reason === 'quota') ? '额度暂停' : '暂缓'}
                </span>
              )}
              <IconAction label={'管理原生队列 · ' + r.title} name="消息" onClick={() => inspect(r.id)} />
              <IconAction
                label={(show ? '收起' : '设置') + '分组与唤醒时间 · ' + r.title}
                name={show ? 'fold' : 'down'}
                aria-expanded={show}
                onClick={() => expand(show ? '' : r.id)}
              />
            </div>
            {show && <SessionForm view={view} run={run} sid={r.id} group={group ?? ''} options={options} />}
          </div>
        )
      })}
      {rows.length > limit && (
        <Action onClick={() => show(limit + 30)}>继续显示 · 余 {rows.length - limit} 项</Action>
      )}
    </>
  )
}

function SessionForm({
  view,
  run,
  sid,
  group,
  options,
}: Pick<Data, 'view' | 'run'> & { sid: string; group: string; options: { id: string; label: string }[] }) {
  const [name, setName] = useState(group)
  const [minutes, change] = useState('60')
  const [time, when] = useState(localTime(new Date(Date.now() + 3600000)))
  const { revision } = view.data
  const holds = view.data.workflows?.holds.filter((h) => h.sid === sid) ?? []
  return (
    <div className="sat-wf-form">
      <div className="sat-wf-grid">
        <Choice
          label="已有分组"
          value={name ? 'group:' + name : ''}
          placeholder="自定义分组"
          items={[{ id: '', label: '未分组' }, ...options]}
          onChange={(id) => setName(id.slice(6))}
        />
        <div className="sat-wf-row">
          <input
            className="sat-wf-fill"
            aria-label="分组名称"
            placeholder="输入新分组，留空移出"
            maxLength={160}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <IconAction
            name="check"
            label="保存分组"
            disabled={name.trim() === group}
            onClick={() => void run({ action: 'group', sid, revision, name })}
          />
        </div>
      </div>
      {holds.map((h) => (
        <small key={h.reason}>
          {h.reason === 'quota' ? '额度暂停' : '已暂缓'} ·{' '}
          {h.until ? stamp(h.until) + ' 自动唤醒' : '等待手动唤醒'}
        </small>
      ))}
      {view.data.paused.includes(sid) && <small>团队成员页还设置了手动暂停，需单独解除。</small>}
      <div className="sat-wf-bar">
        <div className="sat-wf-fill">
          <Choice
            label="暂缓到"
            value={minutes}
            items={[
              { id: '15', label: '15 分钟后' },
              { id: '60', label: '1 小时后' },
              { id: '1440', label: '24 小时后' },
              { id: 'time', label: '指定时间' },
              { id: '0', label: '手动唤醒' },
            ]}
            onChange={change}
          />
        </div>
        {minutes === 'time' && (
          <input
            type="datetime-local"
            aria-label="唤醒时间"
            value={time}
            onChange={(e) => when(e.target.value)}
          />
        )}
        <Action
          title="暂缓向该会话派发团队任务与消息"
          disabled={minutes === 'time' && !time}
          onClick={() =>
            void run({
              action: 'snooze',
              sid,
              revision,
              until:
                minutes === 'time'
                  ? new Date(time).getTime()
                  : minutes === '0'
                    ? 0
                    : Date.now() + Number(minutes) * 60000,
            })
          }
        >
          <Glyph name="blocked" />
          暂缓
        </Action>
        {!!holds.length && (
          <Action
            title="解除额度和定时暂缓，失败任务仍需核对"
            onClick={() => void run({ action: 'wake', sid, revision })}
          >
            <Glyph name="wake" />
            唤醒
          </Action>
        )}
      </div>
    </div>
  )
}

export function Queue({
  view,
  remote,
  run,
  open,
  target,
  change,
}: Data & { remote: TeamRemote; target: string; change: (id: string) => void }) {
  const sessions = roots(view)
  const selected = sessions.find((r) => r.id === target)
  const [items, list] = useState<QueuedItem[]>()
  const [failed, warn] = useState(false)
  const [placeholder, explain] = useState('')
  const [count, reload] = useState(0)
  const sid = selected?.id
  useEffect(() => {
    list(undefined)
    warn(false)
    if (!sid) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        if (document.hidden) return
        const r = await remote.workflow({ action: 'queue', sid }, abort.signal)
        if (!r.ok || !r.value.ok) throw Error()
        if (!abort.signal.aborted) {
          list(r.value.queue ?? [])
          explain(r.value.note)
          warn(false)
        }
      } catch {
        if (!abort.signal.aborted) warn(true)
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(read, 3000)
      }
    }
    void read()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [sid, count, remote])
  const tasks = view.data.teams
    .flatMap((t) =>
      t.tasks
        .filter((a) => (!target || a.sid === target) && !['done', 'cancelled'].includes(a.phase))
        .map((a) => ({ a, t })),
    )
    .sort((a, b) => b.a.priority - a.a.priority || a.a.created - b.a.created)
  const jobs = view.data.jobs.filter(
    (j) => (!target || j.sid === target) && ['queued', 'sent', 'unknown'].includes(j.phase),
  )
  return (
    <>
      <Choice
        label="查看原生队列"
        placeholder="请选择可用会话"
        value={target}
        items={[
          { id: '', label: '全部团队任务 · 选择会话查看原生队列' },
          ...sessions.map((r) => sessionOption(view, r)),
        ]}
        onChange={change}
      />
      {selected && (
        <>
          <div className="sat-wf-bar">
            <strong className="sat-wf-fill">原生消息 · {items?.length ?? '…'}</strong>
            <IconAction label="打开原生对话继续输入" name="chat" onClick={() => open(selected.id)} />
            <IconAction label="刷新原生队列" name="refresh" onClick={() => reload((n) => n + 1)} />
          </div>
          {failed ? (
            <p role="alert">无法读取原生队列，请刷新后重试</p>
          ) : items?.length === 0 ? (
            <p>{placeholder || '当前没有排队或插话中的用户消息。'}</p>
          ) : (
            items?.map((item) => (
              <QueueRow
                key={selected.id + item.id}
                item={item}
                sid={selected.id}
                run={async (q) => {
                  const ok = await run(q)
                  if (ok) reload((n) => n + 1)
                  return ok
                }}
              />
            ))
          )}
        </>
      )}
      <div className="sat-wf-bar">
        <strong>团队派发 · {tasks.length + jobs.length}</strong>
      </div>
      {!tasks.length && !jobs.length && <p>没有排队或待处理的团队任务。</p>}
      {tasks.map(({ a, t }) => {
        const state = taskState(a)
        const sid = teamTarget(view, t)
        return (
          <div key={a.id} className="sat-wf-row sat-wf-entry">
            <Glyph name={state.icon} />
            <div className="sat-wf-fill">
              <strong>{a.title}</strong>
              <small>
                {t.name} · {view.sessions.find((r) => r.id === a.sid)?.title ?? '待分配'}
              </small>
            </div>
            <span className="sat-wf-tag">{state.label}</span>
            {sid && (
              <IconAction
                label={'打开团队调整优先级或处理审批 · ' + a.title}
                name="任务"
                onClick={() => open(sid, t.id)}
              />
            )}
          </div>
        )
      })}
      {jobs.map((j) => (
        <div key={j.id} className="sat-wf-row sat-wf-entry">
          <Glyph name="消息" />
          <div className="sat-wf-fill">
            <strong>{view.sessions.find((r) => r.id === j.sid)?.title ?? '已移除'}</strong>
            <small>{j.body.slice(0, 180)}</small>
          </div>
          <span className="sat-wf-tag">
            {j.phase === 'queued' ? '排队中' : j.phase === 'sent' ? '已发送' : '待核对'}
          </span>
          <IconAction label="查看团队消息" name="消息" onClick={() => open(j.sid, j.tid)} />
        </div>
      ))}
    </>
  )
}

function QueueRow({ item, sid, run }: { item: QueuedItem; sid: string; run: Run }) {
  const [draft, edit] = useState<{ text: string; version: string }>()
  const target = { sid, item: item.id, version: item.version }
  return (
    <div className="sat-wf-entry">
      {draft ? (
        <div className="sat-wf-form">
          <textarea
            aria-label="编辑排队消息"
            rows={3}
            autoFocus
            maxLength={12000}
            value={draft.text}
            onChange={(e) => edit({ ...draft, text: e.target.value })}
          />
          {draft.version !== item.version && <p role="alert">消息已变化，请取消后重新核对。</p>}
          <div className="sat-wf-row">
            <Action onClick={() => edit(undefined)}>取消</Action>
            <Action
              className="main"
              disabled={!draft.text.trim() || draft.version !== item.version}
              onClick={() => void run({ ...target, action: 'edit', text: draft.text })}
            >
              保存
            </Action>
          </div>
        </div>
      ) : (
        <div className="sat-wf-row">
          <div className="sat-wf-fill">
            <small>{item.steering ? '插话中' : '排队中'}</small>
            {item.text}
          </div>
          {item.editable && <IconAction label="编辑排队消息" name="edit" onClick={() => edit(item)} />}
          {item.steerable && (
            <IconAction
              label="插入当前回合"
              name="wake"
              onClick={() => void run({ ...target, action: 'steer' })}
            />
          )}
          <Confirm label="移除排队消息" action={() => run({ ...target, action: 'remove' })} />
        </div>
      )}
    </div>
  )
}
