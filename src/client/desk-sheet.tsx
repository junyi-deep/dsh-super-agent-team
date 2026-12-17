import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { engine } from '../shared/schema.ts'
import type { Command, Result, Snapshot, Team } from '../shared/schema.ts'
import type { DeskAction } from '../shared/desk.ts'
import { historical, missionsOf, type Group } from '../shared/missions.ts'
import { blockedBy } from '../shared/projects.ts'
import { Action, Disclosure } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { Choice } from './choice.tsx'
import { BotAvatar, BotAvatarEditor } from './bot-avatar.tsx'
import { DeskAdmin } from './desk-admin.tsx'
import type { DeskProps, Sheet } from './desk.tsx'
import { scopeDesk, timeline } from './desk-view.ts'
import { taskState } from './presentation.ts'
import { stamp } from './workflow-common.tsx'

const heading = {
  new: '新需求',
  bot: '主控名片',
  request: '需求详情',
  intake: '外部消息与回复',
  projects: '项目与团队',
}
type Props = DeskProps & {
  drafts: Map<string, { tid: string; text: string; draft: boolean }>
  sheet: Sheet
  view: ReturnType<typeof scopeDesk>
}
type Context = Props & {
  snapshot: Snapshot
  send: (value: Extract<DeskAction, { tid: string }> | Command) => Promise<Result | undefined>
  reload: () => Promise<void>
}
export function DeskSheet(props: Props) {
  const { sheet, remote, setSheet, desk, active, refresh } = props
  const [snapshot, set] = useState<Snapshot>()
  const [busy, lock] = useState(false)
  const sending = useRef(false)
  const [error, warn] = useState('')
  const [notice, notify] = useState<{ ok: boolean; note: string }>()
  const [refreshing, setRefreshing] = useState(false)
  const feedback = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const serial = useRef(0)
  const reload = useCallback(async () => {
    const id = ++serial.current
    try {
      const r = await remote.snapshot({})
      if (id !== serial.current) return false
      if (!r.ok) throw r.error
      set(r.value)
      warn('')
      return true
    } catch {
      if (id === serial.current) warn('无法读取最新状态，请刷新后重试')
      return false
    }
  }, [remote])
  useLayoutEffect(() => {
    title.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!notice?.ok) return
    const timer = setTimeout(() => {
      if (!feedback.current?.matches(':hover, :focus-within')) notify(undefined)
    }, 4500)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (active && !sending.current && snapshot?.data.revision !== desk.revision) void reload()
    return () => {
      serial.current++
    }
  }, [active, desk.revision, reload])
  const update = async () => {
    await reload()
    refresh()
  }
  const manualRefresh = async () => {
    if (refreshing || sending.current) return
    setRefreshing(true)
    notify(undefined)
    try {
      if (await reload()) notify({ ok: true, note: '已刷新' })
      refresh()
    } finally {
      setRefreshing(false)
    }
  }
  const send: Context['send'] = async (value) => {
    if (sending.current) return
    sending.current = true
    lock(true)
    notify(undefined)
    try {
      const r = 'tid' in value ? await remote.desk(value) : await remote.command(value)
      if (!r.ok) throw r.error
      notify({ ok: r.value.ok, note: r.value.note })
      await update()
      return r.value
    } catch {
      notify({ ok: false, note: '未能确认操作结果，请先刷新核对。' })
    } finally {
      sending.current = false
      lock(false)
    }
  }
  const data = snapshot && { ...props, snapshot, send, reload: update }
  const team = snapshot?.data.teams.find((t) => t.id === sheet.tid)
  const root = team && missionsOf(team).find((m) => m.id === sheet.mid)
  const admin = sheet.kind === 'projects' || sheet.kind === 'intake'
  return (
    <section
      className="sat-desk-sheet"
      onKeyDown={(e) => {
        if (
          !busy &&
          e.key === 'Escape' &&
          !e.defaultPrevented &&
          !e.nativeEvent.isComposing &&
          !(e.target as HTMLElement).matches('input,textarea,[aria-expanded=true]')
        ) {
          e.stopPropagation()
          setSheet()
        }
      }}
    >
      <div className="sat-home-actions">
        <IconAction name="back" label="返回需求总览" disabled={busy} onClick={() => setSheet()} />
        <h2 ref={title} tabIndex={-1}>
          {root?.code || heading[sheet.kind]}
        </h2>
        {!!team && !admin && (
          <small className="sat-sheet-identity">
            <BotAvatar id={team.id} avatar={team.bot?.avatar} size={22} />
            <span>{team.name}</span>
          </small>
        )}
        <div className="sat-desk-spacer" />
        {busy && <small role="status">正在提交…</small>}
        <IconAction
          name={busy || refreshing ? 'running' : 'refresh'}
          label="刷新详情"
          aria-busy={busy || refreshing}
          disabled={busy || refreshing}
          onClick={() => void manualRefresh()}
        />
      </div>
      {error && (
        <div role="alert" className="sat-home-error">
          {error}
          <Action disabled={refreshing} onClick={() => void manualRefresh()}>
            重试
          </Action>
        </div>
      )}
      {!snapshot && !error && <p role="status">读取中…</p>}
      {data && (
        <fieldset disabled={busy || !!error} aria-busy={busy}>
          {sheet.kind === 'projects' || sheet.kind === 'intake' ? (
            <DeskAdmin
              data={data.snapshot}
              remote={remote}
              refresh={update}
              tab={sheet.kind}
              tid={sheet.tid}
              mid={sheet.mid}
            />
          ) : sheet.kind === 'new' ? (
            <Composer {...data} />
          ) : !team ? (
            <p>团队已移除</p>
          ) : sheet.kind === 'bot' ? (
            <Profile {...data} team={team} />
          ) : !root ? (
            <p>需求已移除</p>
          ) : (
            <Detail {...data} team={team} root={root} />
          )}
        </fieldset>
      )}
      {notice && (
        <div ref={feedback} className="sat-desk-feedback" role={notice.ok ? 'status' : 'alert'}>
          <Glyph name={notice.ok ? 'check' : 'failed'} solid />
          <span>{notice.note}</span>
          <IconAction name="close" label="关闭操作提示" onClick={() => notify(undefined)} />
        </div>
      )}
    </section>
  )
}

function Profile({ snapshot, team, open, send, view }: Context & { team: Team }) {
  const bot = team.bot
  const lead = view.byId.get(team.leader)
  if (!bot) return <p>主控资料尚未就绪，请刷新。</p>
  return (
    <form
      className="sat-desk-form"
      onSubmit={(e) => {
        e.preventDefault()
        const values = new FormData(e.currentTarget)
        void send({
          action: 'bot',
          tid: team.id,
          revision: snapshot.data.revision,
          bot: {
            handle: String(values.get('handle')).trim(),
            bio: String(values.get('bio')).trim(),
            avatar: String(values.get('avatar')).trim(),
            accepting: values.has('accepting'),
          },
        })
      }}
    >
      <div className="sat-bot-summary">
        <span>
          {view.space(team.wid)} · {lead?.title || '主控不可用'}
        </span>
        {lead?.wid === team.wid && (
          <IconAction name="chat" label="打开主控会话" onClick={() => open(team.leader)} />
        )}
      </div>
      <div className="sat-bot-fields">
        <BotAvatarEditor id={team.id} avatar={bot.avatar} />
        <label>
          主控别名
          <input
            name="handle"
            defaultValue={bot.handle}
            pattern={'[a-z][a-z0-9_\\x2d]{1,31}'}
            maxLength={32}
            spellCheck={false}
            required
          />
        </label>
      </div>
      <small>
        以小写字母开头，可用数字、下划线和短横线，共 2–32 个字符。改名后请用新别名点名。
      </small>
      <label>
        职责简介
        <textarea
          name="bio"
          defaultValue={bot.bio}
          maxLength={240}
          rows={3}
          placeholder="例如，支付系统需求与故障排查"
        />
      </label>
      <label className="sat-desk-check">
        <input type="checkbox" name="accepting" defaultChecked={bot.accepting} />
        接受新需求
      </label>
      <small>关闭只暂停接单，已派发的工作继续执行。</small>
      <div>
        <Action className="main" type="submit">
          保存名片
        </Action>
      </div>
    </form>
  )
}

function Composer({
  snapshot,
  sheet,
  desk,
  send,
  setSheet,
  root,
  drafts,
}: Context & { root?: Group }) {
  // In-memory only. Returning to another Bot or request must never carry over this text.
  const key = JSON.stringify([sheet.kind, sheet.tid, root?.id])
  const [initial] = useState(() => drafts.get(key))
  const [tid, pick] = useState(
    initial?.tid ?? (sheet.tid || (desk.bots.length === 1 ? desk.bots[0]!.tid : '')),
  )
  const [text, write] = useState(initial?.text ?? '')
  const bot = desk.bots.find((b) => b.tid === tid)
  const [draft, save] = useState(initial?.draft ?? false)
  useLayoutEffect(() => {
    if (text) drafts.set(key, { tid, text, draft })
    else drafts.delete(key)
  }, [drafts, key, tid, text, draft])
  const canSubmit =
    !!bot && !!text.trim() && (root || bot.accepting) && (draft || bot.available || !!root)
  return (
    <form
      className="sat-desk-form"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!canSubmit) return
        const base = { tid, revision: snapshot.data.revision, text: text.trim() }
        const result = await send(
          root ? { action: 'append', mid: root.id, ...base } : { action: 'create', draft, ...base },
        )
        if (!result?.ok) return
        drafts.delete(key)
        write('')
        if (!root && result.id) setSheet({ kind: 'request', tid, mid: result.id })
      }}
    >
      {!root && (
        <label>
          交给主控
          <Choice
            value={tid}
            label="选择主控"
            placeholder="选择主控"
            items={desk.bots.map((b) => ({
              id: b.tid,
              botAvatar: b.avatar,
              label:
                (snapshot.data.teams.find((t) => t.id === b.tid)?.name || '') +
                ' · @' +
                b.handle +
                (b.reason ? ' · ' + b.reason : ''),
              disabled: !b.accepting,
            }))}
            onChange={pick}
          />
        </label>
      )}
      <label>
        {root ? '补充要求' : '需求内容'}
        <textarea
          rows={root ? 3 : 6}
          required
          value={text}
          maxLength={5000}
          onChange={(e) => write(e.target.value)}
          placeholder={root ? '追加到本次需求，交给原主控规划' : '描述要解决的问题与预期交付…'}
        />
      </label>
      {!root && (
        <label className="sat-desk-check">
          <input type="checkbox" checked={draft} onChange={(e) => save(e.target.checked)} />
          只存入待办，稍后规划
        </label>
      )}
      <div className="sat-desk-inline">
        <small>
          {bot?.reason || (draft ? '不会唤醒主控' : '主控会按当前团队的审批规则规划和派发')}
        </small>
        <Action
          type="submit"
          title={draft ? '保存待办' : '交给主控规划，可能消耗模型额度'}
          className="main"
          disabled={!canSubmit}
        >
          <Glyph name={draft ? 'bookmark' : 'send'} />
          {draft ? '存入待办' : root ? '提交补充' : '提交需求'}
        </Action>
      </div>
    </form>
  )
}

const kinds = {
  request: ['收到需求', 'chat'],
  plan: ['规划', 'plan'],
  error: ['需核对', 'failed'],
  append: ['补充要求', 'plus'],
  dismiss: ['忽略', 'cancelled'],
  cancel: ['取消申请', 'cancelled'],
  review: ['终验', '审批'],
  archive: ['归档', 'bookmark'],
} as const
const receipts = {
  pending: '待发送',
  sending: '发送中',
  unknown: '待核对',
  sent: '已送达',
  blocked: '已冻结',
  failed: '发送失败',
}
function Detail(props: Context & { root: Group; team: Team }) {
  const { view, team: t, root: m, snapshot, open, send, reload, remote, desk } = props
  const [extra, show] = useState<'projects' | 'intake' | 'append'>()
  const supplement = useRef<HTMLDivElement>(null)
  const appendButton = useRef<HTMLButtonElement | null>(null)
  const [confirm, arm] = useState(false)
  const resolve = (cancel: boolean) =>
    send({
      action: 'resolveCancel',
      tid: t.id,
      revision: snapshot.data.revision,
      mid: m.id,
      cancel,
    })
  const card = desk.cards.find((c) => c.tid === t.id && c.mid === m.id)
  const revision = snapshot.data.revision
  const sid = [t.leader, ...t.members.map((r) => r.sid)].find(
    (id) => view.byId.get(id)?.wid === t.wid,
  )
  const go = (task?: string) =>
    sid && open(sid, t.id, false, { mission: m.id, task, page: 'tasks' })
  const command = (action: Command['action'], flag = true) =>
    send({ action, revision, mission: m.id, team: t.id, flag })
  const act = (action: 'start' | 'dismiss') => send({ action, tid: t.id, revision, mid: m.id })
  const planner = m.external
    ? m.isolated?.find((x) => x.member === t.leader)?.sid
    : view.byId.get(t.leader)?.wid === t.wid
      ? t.leader
      : undefined
  const blocked = blockedBy(snapshot.data, m.id)
  const issue = desk.issues.find(
    (i) => i.tid === t.id && i.mid === m.id && (i.task || i.reason === '等待答复'),
  )
  const answer = issue?.reason === '等待答复' && view.byId.get(issue.sid)?.pending
  const problem = m.steps.some((a) => a.phase === 'failed' || a.phase === 'unknown')
  const group = problem && !m.accepted && !m.archived ? 'failed' : card?.group || 'todo'
  const mark = {
    done: 'check',
    archived: 'bookmark',
    running: 'running',
    attention: 'bell',
    failed: 'failed',
    todo: 'blocked',
  } as const
  const badge =
    group === 'attention' && card?.reason && card.reason.length <= 6 ? card.reason : m.status
  const summary = [
    ...new Set(
      [blocked || card?.reason, card?.activity].filter(
        (x) => x && x !== badge && x !== m.status && x !== m.title,
      ),
    ),
  ].join(' · ')
  const delivery =
    snapshot.data.intake?.outbox.filter((d) => d.botId === t.id && d.mission === m.id) || []
  const events = timeline(t, m, (id) => view.byId.get(id), view.space)
  const legacy = m.id === historical
  const closed = m.accepted || m.archived || m.dismissed || m.cancelRequested
  const canPlan = m.pending && !m.planning && !closed
  const canAppend = !legacy && !closed && !m.pending && !m.planning
  const next = !canPlan && !closed && (answer || (issue?.task && sid))
  useLayoutEffect(() => {
    if (extra !== 'append') return
    if (canAppend) supplement.current?.querySelector('textarea')?.focus()
    else show(undefined)
  }, [extra, canAppend])
  useEffect(() => {
    if (!confirm) return
    const timer = setTimeout(() => arm(false), 5000)
    return () => clearTimeout(timer)
  }, [confirm])
  return (
    <div className="sat-desk-detail" data-phase={group}>
      <div className="sat-request-head">
        <h3>{m.title}</h3>
        <span role="status" className="sat-request-state">
          <Glyph key={group} name={mark[group]} solid /> {badge}
        </span>
      </div>
      <div className="sat-request-meta">
        {t.bot && <span>@{t.bot.handle}</span>}
        {card?.project && (
          <span>
            <Glyph name="folder" />
            {card.project}
          </span>
        )}
        {card?.source && (
          <span>
            <Glyph name={m.external ? 'link' : 'chat'} />
            {card.source}
          </span>
        )}
        {!!m.created && (
          <span>
            <Glyph name="history" />
            {stamp(m.created)}
          </span>
        )}
        {!!card?.tokens && (
          <span>
            <Glyph name="wake" />
            {card.tokens.toLocaleString()} Token
          </span>
        )}
      </div>
      {m.request !== m.title && <p className="sat-desk-brief">{m.request}</p>}
      {summary && <p className="sat-request-hint">{summary}</p>}
      {m.pending && m.pending !== m.request && (
        <p className="sat-desk-brief">待处理要求 · {m.pending}</p>
      )}
      {m.cancelRequested && (
        <div role="alert">
          <p>来源已申请取消。确认后将停止未完成的步骤，请先核对执行中的工作。</p>
          <div className="sat-desk-inline">
            <Action onClick={() => void resolve(false)}>保留需求</Action>
            <Action className="danger" onClick={() => void resolve(true)}>
              确认取消需求
            </Action>
          </div>
        </div>
      )}
      <div className="sat-desk-inline sat-request-tools">
        {canPlan && (
          <>
            <Action
              className="main"
              title="将待处理内容交给主控规划，可能消耗模型额度"
              onClick={() => void act('start')}
            >
              <Glyph name="plan" />
              {m.draft ? '开始规划' : '批准规划'}
            </Action>
            <Action
              className="danger"
              title={confirm ? '再次点击，忽略本次请求' : '忽略本次请求，需要再次确认'}
              onBlur={() => arm(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  arm(false)
                }
              }}
              onClick={() => {
                if (confirm) void act('dismiss')
                arm(!confirm)
              }}
            >
              <Glyph name={confirm ? 'check' : 'cancelled'} solid={confirm} />
              {confirm ? '确认忽略本次请求' : '忽略'}
            </Action>
          </>
        )}
        {next && issue && (
          <Action
            className="main"
            title={answer ? '在原生会话中答复' : '在团队编排中处理 · ' + issue.reason}
            onClick={() => (answer ? open(issue.sid) : go(issue.task))}
          >
            <Glyph name={answer ? 'chat' : '审批'} />
            {answer ? '前往答复' : issue.reason === '待批准计划' ? '前往审批' : '处理步骤'}
          </Action>
        )}
        {!legacy &&
          !m.dismissed &&
          !m.cancelRequested &&
          !m.pending &&
          !m.planning &&
          m.ready &&
          !m.hold &&
          !m.archived && (
            <Action
              className={m.accepted ? '' : 'main'}
              title={m.accepted ? '重新打开，继续跟进' : '确认所有交付项均已验收'}
              onClick={() => void command('acceptMission', !m.accepted)}
            >
              <Glyph name={m.accepted ? 'history' : 'check'} />
              {m.accepted ? '重新打开' : '最终验收通过'}
            </Action>
          )}
        {m.accepted && (
          <Action
            title={m.archived ? '恢复到已完成列表' : '移入归档列表'}
            onClick={() => void command('archiveMission', !m.archived)}
          >
            <Glyph name="bookmark" />
            {m.archived ? '恢复归档' : '归档'}
          </Action>
        )}
        {sid && (
          <Action
            className={m.hold && !next && !closed && !canPlan ? 'main' : 'sat-request-short'}
            aria-label={m.hold && !closed ? '确认范围' : '查看编排'}
            title="在团队编排中查看此需求和处理审批"
            onClick={() => go()}
          >
            <Glyph name="graph" />
            <span>{m.hold && !closed ? '确认范围' : '查看编排'}</span>
          </Action>
        )}
        {canAppend && (
          <Action
            className="sat-request-short"
            aria-label="补充"
            aria-expanded={extra === 'append'}
            title={extra === 'append' ? '收起补充要求' : '在本需求中继续补充'}
            onClick={(e) => {
              appendButton.current = e.currentTarget
              show(extra === 'append' ? undefined : 'append')
            }}
          >
            <Glyph name={extra === 'append' ? 'close' : 'plus'} />
            <span>补充</span>
          </Action>
        )}
        {!legacy && (
          <Action
            className="sat-request-short"
            aria-label="项目与依赖"
            aria-expanded={extra === 'projects'}
            title={extra === 'projects' ? '收起项目与依赖' : '分配项目、管理前置需求和记忆'}
            onClick={() => show(extra === 'projects' ? undefined : 'projects')}
          >
            <Glyph name={extra === 'projects' ? 'close' : 'folder'} />
            <span>项目与依赖</span>
          </Action>
        )}
        {m.external && (
          <Action
            aria-expanded={extra === 'intake'}
            title={extra === 'intake' ? '收起接入与回复记录' : '查看接入与回复记录'}
            onClick={() => show(extra === 'intake' ? undefined : 'intake')}
          >
            <Glyph name={extra === 'intake' ? 'close' : card?.deliveryError ? 'failed' : 'link'} />
            回复{delivery.length ? ' · ' + receipts[delivery.at(-1)!.state] : ''}
          </Action>
        )}
        {planner && view.byId.has(planner) && (
          <IconAction
            name="chat"
            label={m.external ? '打开本需求的独立主控会话' : '打开主控会话'}
            onClick={() => open(planner)}
          />
        )}
      </div>
      {canAppend && (
        <div
          ref={supplement}
          hidden={extra !== 'append'}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return
            e.stopPropagation()
            show(undefined)
            appendButton.current?.focus()
          }}
        >
          <Composer {...props} />
        </div>
      )}
      {extra && extra !== 'append' && (
        <DeskAdmin
          key={extra}
          data={snapshot}
          remote={remote}
          refresh={reload}
          tid={t.id}
          mid={m.id}
          tab={extra}
        />
      )}
      {!!m.units.length && (
        <section className="sat-request-deliveries" aria-label="交付进度">
          <h3>
            交付项
            <small>
              {m.done} / {m.units.length}
            </small>
            <progress aria-label="已交付" max={m.units.length} value={m.done} />
            <small>
              {m.completedSteps} / {m.steps.length} 步完成
            </small>
          </h3>
          {m.units.map((u) => (
            <Unit key={u.id} unit={u} view={view} open={open} locate={sid ? go : undefined} />
          ))}
        </section>
      )}
      {!!events.length && <Activity events={events} />}
    </div>
  )
}

function Unit({
  unit,
  view,
  open,
  locate,
}: {
  unit: Group['units'][number]
  view: Context['view']
  open: Context['open']
  locate?: (task: string) => void
}) {
  const [folded, fold] = useState(false)
  const grouped = unit.tasks.length > 1 || unit.tasks[0]?.title !== unit.title
  return (
    <section className="sat-request-unit">
      {grouped && (
        <Action
          className="sat-unit-name"
          aria-expanded={!folded}
          title={(folded ? '展开交付步骤 · ' : '收起交付步骤 · ') + unit.title}
          onClick={() => fold(!folded)}
        >
          <Glyph name="down" />
          <span>{unit.title}</span>
          {(folded || unit.tasks.length > 1) && <small>{unit.status}</small>}
        </Action>
      )}
      <div hidden={grouped && folded}>
        {unit.tasks.map((a) => {
          const state = taskState(a)
          const r = view.byId.get(a.routed ?? a.sid)
          return (
            <div key={a.id} className="sat-request-task" data-step={state.icon}>
              <div className="sat-desk-step">
                <Action
                  title={'定位步骤 · ' + a.title}
                  disabled={!locate}
                  onClick={() => locate?.(a.id)}
                >
                  <Glyph key={state.icon} name={state.icon} solid />
                  <span>{a.title}</span>
                  <small>{state.label}</small>
                </Action>
                {r && (
                  <Action title={'打开执行会话 · ' + r.title} onClick={() => open(r.id)}>
                    <AgentIcon agent={engine(r.provider)} />
                    <span>{r.title}</span>
                  </Action>
                )}
              </div>
              {(a.result || a.proof || a.files.length > 0 || a.note) && (
                <details>
                  <Disclosure title={'查看结果和证据 · ' + a.title}>
                    <Glyph name="down" />
                    结果与证据
                  </Disclosure>
                  {a.result && <p>{a.result}</p>}
                  {a.note && <p>{a.note}</p>}
                  {a.proof && <p>证据 · {a.proof}</p>}
                  {!!a.files.length && <p>关联文件 · {a.files.join('、')}</p>}
                </details>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function Activity({ events }: { events: ReturnType<typeof timeline> }) {
  const [limit, more] = useState(6)
  return (
    <section className="sat-request-activity">
      <h3>
        往来动态 <small>{events.length}</small>
      </h3>
      <ol>
        {events.slice(0, limit).map((row, i) => {
          const [kind, icon] = Object.hasOwn(kinds, row.kind)
            ? kinds[row.kind as keyof typeof kinds]
            : ([row.kind, '消息'] as const)
          return (
            <li key={[row.at, row.kind, events.length - i].join(':')} data-event={icon}>
              <Glyph name={icon} />
              <div>
                <small>
                  <span>{kind}</span>
                  <time>{stamp(row.at)}</time>
                </small>
                <p>{row.text}</p>
              </div>
            </li>
          )
        })}
      </ol>
      {events.length > limit && (
        <Action
          title="展开更早的往来动态"
          className="sat-home-more"
          onClick={() => more(limit + 12)}
        >
          <Glyph name="down" />
          更早的动态 · 还剩 {events.length - limit} 条
        </Action>
      )}
    </section>
  )
}
