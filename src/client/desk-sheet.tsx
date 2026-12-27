import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { engine } from '../shared/schema.ts'
import type { Command, Result, Snapshot, Team, Task } from '../shared/schema.ts'
import type { DeskAction } from '../shared/desk.ts'
import { historical, missionsOf, type Group } from '../shared/missions.ts'
import { blockedBy } from '../shared/projects.ts'
import { Action, Disclosure } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { MissionActions } from './mission-actions.tsx'
import { Choice } from './choice.tsx'
import { BotAvatar, BotAvatarEditor } from './bot-avatar.tsx'
import { DeskAdmin } from './desk-admin.tsx'
import type { DeskProps, Sheet } from './desk.tsx'
import { scopeDesk, timeline } from './desk-view.ts'
import { taskState } from './presentation.ts'
import { TaskRecovery } from './task-recovery.tsx'
import { useDeskScroll } from './desk-scroll.ts'
import { stamp } from './workflow-common.tsx'

const heading = {
  new: '新需求',
  bot: '主控名片',
  request: '需求详情',
  projects: '项目与团队',
}
type Props = DeskProps & {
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
      let note = r.value.note
      if (r.value.ok && note === '已更新') {
        if (value.action === 'acceptMission')
          note =
            value.flag === false
              ? '已重新打开需求'
              : '已通过终验' + (value.deliveryVersion ? ' · v' + value.deliveryVersion : '')
        if (value.action === 'rework') note = '已退回修改，关联交付将重新验收'
        if (value.action === 'archiveMission') note = value.flag ? '已归档，进度与证据已保留' : '已恢复需求'
      }
      notify({ ok: r.value.ok, note })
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
  const admin = sheet.kind === 'projects'
  return (
    <section
      className="sat-desk-sheet"
      onClickCapture={() => {
        if (notice?.ok) notify(undefined)
      }}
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
            <span>{props.view.teams.find((row) => row.id === team.id)?.name || team.name}</span>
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
          {sheet.kind === 'projects' ? (
            <DeskAdmin
              templates={sheet.templates}
              data={data.snapshot}
              remote={remote}
              refresh={update}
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
      <small>以小写字母开头，可用数字、下划线和短横线，共 2–32 个字符。改名后请用新别名点名。</small>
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
        接受新需求和主控消息
      </label>
      <small>关闭后暂停接收新需求和跨会话消息，已派发的工作继续执行。</small>
      <div>
        <Action className="main" type="submit">
          保存名片
        </Action>
      </div>
    </form>
  )
}

function Composer(props: Context & { root?: Group }) {
  const { snapshot, sheet, view, desk, openFrom, root } = props
  const [tid, pick] = useState(sheet.tid || (desk.bots.length === 1 ? desk.bots[0]!.tid : ''))
  const [target, select] = useState('')
  const team = snapshot.data.teams.find((t) => t.id === tid)
  const source = !root ? openFrom : undefined
  const sourceRow = source && view.byId.get(source.sid)
  const related =
    source && team
      ? missionsOf(team).filter(
          (m) =>
            m.source?.sid === source.sid &&
            m.source.wid === source.wid &&
            !m.external &&
            !m.archived &&
            !m.accepted &&
            !m.cancelRequested &&
            !m.dismissed &&
            (!m.pending || m.planning),
        )
      : []
  const current = root ?? related.find((m) => m.id === target)
  return (
    <section className="sat-desk-form">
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
                (view.teams.find((t) => t.id === b.tid)?.name || '') +
                ' · @' +
                b.handle +
                (b.reason ? ' · ' + b.reason : ''),
              disabled: !b.accepting && !source,
            }))}
            onChange={(id) => {
              pick(id)
              select('')
            }}
          />
        </label>
      )}
      {source && (
        <small className="sat-request-origin">
          <Glyph name="link" />
          {sourceRow?.wid === source.wid
            ? '来源 · ' + view.space(source.wid) + ' / ' + sourceRow.title
            : '来源会话不可用'}
        </small>
      )}
      {!root && (related.length > 0 || target) && (
        <label>
          需求归属
          <Choice
            label="新建或补充原需求"
            value={target}
            required
            items={[
              { id: '', label: '新建需求' },
              ...related.map((m) => ({ id: m.id, label: '补充 · ' + m.code + ' ' + m.title })),
            ]}
            onChange={select}
          />
        </label>
      )}
      {target && !current ? (
        <p role="alert">原需求状态已改变，请重新选择。</p>
      ) : (
        <DraftEditor
          {...props}
          key={JSON.stringify([tid, current?.id, source])}
          team={team}
          root={current}
          source={source}
        />
      )}
    </section>
  )
}

type Draft = { key: string; text: string; draft: boolean }
function DraftEditor({
  snapshot,
  desk,
  send,
  setSheet,
  team,
  root,
  source,
  storage,
  sheet,
}: Context & {
  team?: Team
  root?: Group
  source?: { sid: string; wid: string }
}) {
  const tid = team?.id ?? ''
  const parts = ['draft', team?.wid ?? '', tid, root?.id ?? '', source?.wid ?? '', source?.sid ?? '']
  const [value, update] = useState<Draft>(() => {
    const saved = team && storage.get<Draft>(parts)
    if (saved && typeof saved.key === 'string' && typeof saved.text === 'string' && saved.text.length <= 5000)
      return { ...saved, draft: !root && saved.draft === true }
    return { key: crypto.randomUUID(), text: '', draft: false }
  })
  const change = (patch: Partial<Draft>) => {
    const next = { ...value, ...patch, key: crypto.randomUUID() }
    update(next)
    if (team) storage.set(parts, next.text ? next : undefined)
  }
  const { text, draft, key } = value
  const bot = desk.bots.find((b) => b.tid === tid)
  const validSource =
    !source ||
    snapshot.sessions.some((r) => r.id === source.sid && r.wid === source.wid && !r.archived && !r.child)
  const canSubmit =
    validSource && !!bot && !!text.trim() && (root || bot.accepting) && (draft || bot.available)
  return (
    <form
      className="sat-desk-form sat-request-editor"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!canSubmit) return
        const base = { tid, revision: snapshot.data.revision, text: text.trim(), key, source }
        const result = await send(
          root ? { action: 'append', mid: root.id, ...base } : { action: 'create', draft, ...base },
        )
        if (!result?.ok) return
        change({ text: '' })
        if (sheet.kind === 'new' && result.id) setSheet({ kind: 'request', tid, mid: result.id })
      }}
    >
      <label>
        {root ? '补充要求' : '需求内容'}
        <textarea
          rows={root ? 3 : 6}
          required
          value={text}
          disabled={!team}
          maxLength={5000}
          onChange={(e) => change({ text: e.target.value })}
          placeholder={
            !team
              ? '先选择接收需求的主控'
              : root
                ? '补充验收条件、边界或新发现…'
                : '描述要解决的问题与预期交付…'
          }
        />
      </label>
      {!root && (
        <label className="sat-desk-check">
          <input type="checkbox" checked={draft} onChange={(e) => change({ draft: e.target.checked })} />
          只存入待办，稍后规划
        </label>
      )}
      <div className="sat-desk-inline">
        <small>
          {root?.planning
            ? '正在规划，补充将排入下一轮'
            : !validSource
              ? '请从有效的来源会话重试'
              : draft
                ? '不会唤醒主控'
                : ((!root || !bot?.available) && bot?.reason) || '按当前团队审批规则执行'}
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
  comment: ['批注', '消息'],
  rework: ['退回修改', 'back'],
  recovery: ['工作交接', 'handoff'],
  dismiss: ['忽略', 'cancelled'],
  cancel: ['取消申请', 'cancelled'],
  review: ['终验', '审批'],
  archive: ['归档', 'bookmark'],
} as const
function Detail(props: Context & { root: Group; team: Team }) {
  const { view, team: t, root: m, snapshot, open, send, reload, remote, desk } = props
  const [extra, show] = useState<'projects' | 'append'>()
  const supplement = useRef<HTMLDivElement>(null)
  const appendButton = useRef<HTMLButtonElement | null>(null)
  const [confirm, arm] = useState(false)
  const detail = useRef<HTMLDivElement>(null)
  const { storage, active, onRead } = props
  const origin = !m.external && m.source && view.byId.get(m.source.sid)
  const source =
    origin && origin.wid === (m.source?.wid || t.members.find((member) => member.sid === origin.id)?.wid)
      ? origin
      : undefined
  const latest =
    m.deliveryVersion &&
    m.steps.find((a) => a.deliveryVersion === m.deliveryVersion && ['done', 'review'].includes(a.phase))
  const [opened, setOpened] = useState(m.deliveryVersion)
  const readingPane = useRef<HTMLElement>(null)
  const readingScope = JSON.stringify(['reading', t.wid, t.id, m.id])
  useLayoutEffect(() => {
    readingPane.current = detail.current?.closest<HTMLElement>('.sat-desk-main') ?? null
  }, [])
  useDeskScroll(readingPane, storage, readingScope, active)
  useEffect(() => {
    // Mark only the version loaded into this detail. A polling update that
    // arrives while reading a previous outcome requires an explicit view.
    const node = detail.current?.querySelector<HTMLElement>('.sat-latest-result')
    if (!node || !active || !opened || opened !== m.deliveryVersion) return
    let visible = false
    const read = () => {
      if (
        visible &&
        document.visibilityState === 'visible' &&
        node.isConnected &&
        node.dataset.version === String(opened)
      )
        onRead(t.id, m.id, opened)
    }
    const observer = new IntersectionObserver((entries) => {
      visible = !!entries.at(-1)?.isIntersecting
      read()
    })
    observer.observe(node)
    document.addEventListener('visibilitychange', read)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', read)
    }
  }, [active, opened, m.deliveryVersion, m.id, t.id, onRead, !!latest])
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
  const sid = [t.leader, ...t.members.map((r) => r.sid)].find((id) => view.byId.get(id)?.wid === t.wid)
  const go = (task?: string) => sid && open(sid, t.id, false, { mission: m.id, task, page: 'tasks' })
  const command = (action: Command['action'], flag = true) =>
    send({ action, revision, mission: m.id, team: t.id, flag, deliveryVersion: m.deliveryVersion })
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
  const badge = m.archived
    ? '已归档'
    : group === 'attention' && card?.reason && card.reason.length <= 6
      ? card.reason
      : m.status
  const summary = [
    ...new Set(
      [blocked || card?.reason, card?.activity].filter(
        (x) => x && x !== badge && x !== m.status && x !== m.title,
      ),
    ),
  ].join(' · ')
  const events = timeline(t, m, (id) => view.byId.get(id), view.space)
  const legacy = m.id === historical
  const closed = m.accepted || m.archived || m.dismissed || m.cancelRequested
  const canPlan = m.pending && !m.planning && !closed
  const canAppend = !legacy && !closed && (!m.pending || !!m.planning)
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
    <div ref={detail} className="sat-desk-detail" data-phase={group}>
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
        {source ? (
          <Action
            className="sat-request-origin"
            title={'返回来源会话 · ' + view.space(source.wid) + ' / ' + source.title}
            onClick={() => open(source.id)}
          >
            <Glyph name="link" />
            <span>{source.title}</span>
          </Action>
        ) : (
          card?.source && (
            <span>
              <Glyph name={m.external ? 'link' : 'chat'} />
              {m.source ? '来源会话不可用' : card.source}
            </span>
          )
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
      {m.pending && m.pending !== m.request && <p className="sat-desk-brief">待处理要求 · {m.pending}</p>}
      {m.followup && <p className="sat-desk-brief">下一轮补充 · {m.followup.text}</p>}
      {latest &&
        (opened === m.deliveryVersion ? (
          <div className="sat-latest-result" data-version={opened}>
            <small>
              <Glyph name="check" solid />
              {m.accepted ? '已验收' : '最新成果'} · v{opened}
              <span>{latest.title}</span>
            </small>
            <p>{latest.result || latest.proof || latest.note}</p>
          </div>
        ) : (
          <Action
            className="sat-latest-open"
            title="查看最新交付，原版本的批注保留在动态中"
            onClick={() => setOpened(m.deliveryVersion)}
          >
            <Glyph name="preview" />
            查看新成果 · v{m.deliveryVersion}
          </Action>
        ))}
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
          (!latest || opened === m.deliveryVersion) &&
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
        {!legacy && (
          <MissionActions
            data={snapshot.data}
            team={t}
            root={m}
            cmd={send}
            deleted={() => {
              props.storage.set(['draft', t.wid, t.id, m.id, '', ''], undefined)
              props.storage.set(['scroll', readingScope], undefined)
              for (const a of m.steps) props.storage.set(['feedback', t.wid, t.id, m.id, a.id], undefined)
              if (m.source?.wid)
                props.storage.set(['draft', t.wid, t.id, m.id, m.source.wid, m.source.sid], undefined)
              props.setSheet()
            }}
          />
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
        <DeskAdmin key={extra} data={snapshot} remote={remote} refresh={reload} tid={t.id} mid={m.id} />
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
            <Unit key={u.id} unit={u} context={props} locate={sid ? go : undefined} />
          ))}
        </section>
      )}
      {!!events.length && <Activity events={events} />}
    </div>
  )
}

function Unit({
  unit,
  context,
  locate,
}: {
  unit: Group['units'][number]
  context: Context & { team: Team; root: Group }
  locate?: (task: string) => void
}) {
  const { view, open, team, root } = context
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
          const row = view.byId.get(a.routed ?? a.sid)
          const expected = team.members.find((member) => member.sid === a.sid)?.wid
          const r = row?.wid === expected ? row : undefined
          return (
            <div key={a.id} className="sat-request-task" data-step={state.icon}>
              <div className="sat-desk-step">
                <Action title={'定位步骤 · ' + a.title} disabled={!locate} onClick={() => locate?.(a.id)}>
                  <Glyph key={state.icon} name={state.icon} solid />
                  <span>{a.title}</span>
                  <small>{state.label}</small>
                </Action>
                {r && (
                  <Action
                    title={'打开执行会话 · ' + view.space(r.wid) + ' / ' + r.title}
                    onClick={() => open(r.id)}
                  >
                    <AgentIcon agent={r.engine ?? engine(r.provider)} />
                    <span>{r.title}</span>
                  </Action>
                )}
              </div>
              <TaskRecovery task={a} />
              {(a.result || a.proof || a.files.length > 0 || a.note || !!a.history?.length) && (
                <details>
                  <Disclosure title={'查看结果和证据 · ' + a.title}>
                    <Glyph name="down" />
                    结果与证据{a.deliveryVersion ? ' · v' + a.deliveryVersion : ''}
                  </Disclosure>
                  {r && (
                    <small>
                      {view.space(r.wid)} / {r.title}
                      {a.attempt ? ' · 第 ' + a.attempt + ' 次执行' : ''}
                    </small>
                  )}
                  {a.result && <p>{a.result}</p>}
                  {a.note && a.note !== a.result && <p>{a.note}</p>}
                  {a.proof && <p>证据 · {a.proof}</p>}
                  {!!a.files.length && <p>指派范围 · {a.files.join('、')}</p>}
                  {a.history
                    ?.filter((h) => h.run !== a.run || h.number !== a.attempt)
                    .map((h) => (
                      <details key={h.number}>
                        <Disclosure title={'查看第 ' + h.number + ' 次执行的原始结果'}>
                          <Glyph name="down" />第 {h.number} 次执行
                          {h.deliveryVersion ? ' · v' + h.deliveryVersion : ''} · {stamp(h.ended)}
                        </Disclosure>
                        <p>{h.result || h.note}</p>
                        {h.proof && <p>证据 · {h.proof}</p>}
                      </details>
                    ))}
                </details>
              )}
              {!!a.deliveryVersion &&
                ['done', 'review'].includes(a.phase) &&
                !root.archived &&
                !root.dismissed &&
                !root.cancelRequested && <StepReview context={context} task={a} />}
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
        <Action title="展开更早的往来动态" className="sat-home-more" onClick={() => more(limit + 12)}>
          <Glyph name="down" />
          更早的动态 · 还剩 {events.length - limit} 条
        </Action>
      )}
    </section>
  )
}

// A review always retains the version that was visible when the editor was opened.
// New outcomes can arrive between keystrokes without redirecting the user's note.
function StepReview({ context, task }: { context: Context & { team: Team; root: Group }; task: Task }) {
  const { root, team, snapshot, send, storage } = context
  const [edit, choose] = useState<{ kind: 'comment' | 'rework'; version: number }>()
  const area = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const parts = ['feedback', team.wid, team.id, root.id, task.id]
  const [value, update] = useState(() => {
    const saved = storage.get<{ text: string; key: string; version: number }>(parts)
    return saved &&
      typeof saved.text === 'string' &&
      typeof saved.key === 'string' &&
      typeof saved.version === 'number' &&
      saved.text.length <= 4000
      ? saved
      : { text: '', key: crypto.randomUUID(), version: task.deliveryVersion! }
  })
  const change = (text: string) => {
    const next = { text, key: crypto.randomUUID(), version: edit?.version ?? task.deliveryVersion! }
    update(next)
    storage.set(parts, text ? next : undefined)
  }
  useLayoutEffect(() => {
    if (!edit || !area.current) return
    area.current.focus({ preventScroll: true })
    area.current.form?.scrollIntoView({ block: 'nearest' })
  }, [edit])
  const close = () => {
    choose(undefined)
    opener.current?.focus()
  }
  const rework = edit?.kind === 'rework'
  const pending = !!(root.pending || root.planning || root.followup)
  const stale =
    !!edit && (task.deliveryVersion !== edit.version || (!!value.text && value.version !== edit.version))
  const comments =
    root.events?.filter(
      (e) => e.kind === 'comment' && e.task === task.id && e.version === task.deliveryVersion,
    ) ?? []
  return (
    <div className="sat-step-review">
      <div>
        <Action
          aria-expanded={edit?.kind === 'comment'}
          title="添加当前版本的批注，不重新派发"
          onClick={(e) => {
            opener.current = e.currentTarget
            choose(edit?.kind === 'comment' ? undefined : { kind: 'comment', version: task.deliveryVersion! })
          }}
        >
          <Glyph name="消息" />
          批注{!!comments.length && ' · ' + comments.length}
        </Action>
        {!pending && (
          <Action
            aria-expanded={rework}
            title="填写意见，退回此步骤并复验受影响的后续步骤"
            onClick={(e) => {
              opener.current = e.currentTarget
              choose(rework ? undefined : { kind: 'rework', version: task.deliveryVersion! })
            }}
          >
            <Glyph name="back" />
            退回修改
          </Action>
        )}
      </div>
      {edit && (
        <form
          className="sat-desk-form sat-step-editor"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.stopPropagation()
              close()
            }
          }}
          onSubmit={async (e) => {
            e.preventDefault()
            if (stale || !value.text.trim() || (rework && pending)) return
            const common = {
              revision: snapshot.data.revision,
              task: task.id,
              deliveryVersion: edit.version,
              text: value.text.trim(),
            }
            const result = await send(
              rework
                ? { action: 'rework', team: team.id, mission: root.id, ...common }
                : { action: 'comment', tid: team.id, mid: root.id, key: value.key, ...common },
            )
            if (result?.ok) {
              change('')
              close()
            }
          }}
        >
          {!rework &&
            comments.map((note, i) => (
              <blockquote key={i}>
                <small>{stamp(note.at)}</small>
                <p>{note.text.slice(note.text.indexOf('\n') + 1)}</p>
              </blockquote>
            ))}
          <label>
            {rework ? '修改意见' : '批注'} · v{value.text ? value.version : edit.version}
            <textarea
              ref={area}
              required
              readOnly={stale}
              maxLength={4000}
              rows={2}
              value={value.text}
              onChange={(e) => change(e.target.value)}
              placeholder="可注明文件、行号与期望结果…"
            />
          </label>
          {stale && (
            <div className="sat-desk-inline">
              <small role="alert">成果已更新，请核对新版本。</small>
              <Action
                type="button"
                title="保留草稿内容，改为针对最新成果填写"
                onClick={() => {
                  const version = task.deliveryVersion!
                  const next = { ...value, version, key: crypto.randomUUID() }
                  update(next)
                  storage.set(parts, next.text ? next : undefined)
                  choose({ ...edit, version })
                }}
              >
                <Glyph name="refresh" />
                切换至 v{task.deliveryVersion}
              </Action>
            </div>
          )}
          {rework && (
            <small>
              {pending
                ? '正在处理新要求，请先完成规划。'
                : '按团队审批规则重新执行。仅复验依赖本步骤的交付。'}
            </small>
          )}
          <div className="sat-desk-inline">
            <Action type="button" onClick={close}>
              取消
            </Action>
            <Action
              type="submit"
              className="main"
              disabled={!!stale || !value.text.trim() || (rework && pending)}
              title={rework ? '确认退回并按团队策略重新派发' : '保存此版本的批注'}
            >
              <Glyph name={rework ? 'back' : 'check'} />
              {rework ? '确认退回' : '保存批注'}
            </Action>
          </div>
        </form>
      )}
    </div>
  )
}
