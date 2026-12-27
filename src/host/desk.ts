import { actionableTask, openRoles } from '../shared/seats.ts'
import { createHash, randomUUID } from 'node:crypto'
import {
  sessionPaused,
  type Team,
  type State,
  type Result,
  type Catalog,
  type Snapshot,
} from '../shared/schema.ts'
import { botTitle, type Desk, type DeskAction, type Card } from '../shared/desk.ts'
import { historical, missionsOf, type Mission } from '../shared/missions.ts'
import { blockedBy, projectPrefix } from '../shared/projects.ts'
import { assignProject, applyProject, validateProjectGraph } from './projects.ts'
import { assertExternal } from './intake.ts'
import { addMission, rootOf } from './missions.ts'
import { settle, need, findTeam, planApprovalVersion, live } from './board.ts'
import { planningPrompt } from './planning.ts'

export function logEvent(
  m: Mission,
  kind: string,
  text: string,
  reference?: { task: string; version?: number },
) {
  const events = (m.events ??= [])
  events.push({ kind, text: text.slice(0, 5000), at: Date.now(), ...reference })
  if (events.length > 256) events.splice(0, events.length - 256)
}
function numberMissions(s: State, t: Team) {
  assignProject(s, t)
  for (const m of t.missions ?? []) {
    if (m.code) continue
    const prefix = s.projects?.items.find((p) => p.id === m.project)?.prefix ?? projectPrefix(s, t) ?? 'SAT'
    const counters = (s.counters ??= {})
    counters[prefix] = (counters[prefix] ?? 0) + 1
    m.code = prefix + '-' + counters[prefix]
  }
}
// Applied in the same durable write as all legacy command/workflow paths.
export function normalizeDesk(s: State, previous?: State) {
  s.ownerKey ??= randomUUID()
  const seenCodes = new Set<string>()
  for (const t of s.teams)
    for (const m of t.missions ?? []) {
      if (!m.code) continue
      need(!seenCodes.has(m.code), '重复需求编号')
      seenCodes.add(m.code)
      const [prefix, index] = m.code.split('-')
      if (prefix && index) {
        const counters = (s.counters ??= {})
        counters[prefix] = Math.max(counters[prefix] ?? 0, Number(index))
      }
    }
  const used = new Set(s.teams.map((t) => t.bot?.handle))
  const jobs = new Map(s.jobs.map((j) => [j.id, j]))
  for (const t of s.teams) {
    if (!t.bot) {
      const name = t.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 22)
      const base = /^[a-z].+/.test(name) && name !== 'team' ? name : 'bot-' + t.id.slice(0, 6)
      let handle = base
      for (let i = 2; used.has(handle); i++) handle = base + '-' + i
      used.add(handle)
      t.bot = { handle, bio: '', avatar: '', accepting: true }
    }
    const before = previous?.teams.find((x) => x.id === t.id)
    const priorMissions = new Map(before?.missions?.map((m) => [m.id, m]))
    const priorTasks = new Map(before?.tasks.map((a) => [a.id, a]))
    const roots = new Map(t.missions?.map((m) => [m.id, m]))
    // A version identifies the set of outcomes the owner saw. Timestamps can
    // coincide and unrelated board writes must not mark a delivery unread.
    for (const a of t.tasks) {
      if (!a.mission || !['done', 'review'].includes(a.phase)) {
        delete a.deliveryVersion
        continue
      }
      const m = roots.get(a.mission)
      if (!m) continue
      const old = priorTasks.get(a.id)
      if (
        a.deliveryVersion &&
        (!previous ||
          (old &&
            ['done', 'review'].includes(old.phase) &&
            old.mission === a.mission &&
            old.attempt === a.attempt &&
            old.run === a.run &&
            old.result === a.result &&
            old.proof === a.proof))
      )
        continue
      m.deliveryVersion = (m.deliveryVersion ?? 0) + 1
      a.deliveryVersion = m.deliveryVersion
      const attempt = a.history?.find((h) => h.number === a.attempt && h.run === a.run)
      if (attempt) attempt.deliveryVersion = a.deliveryVersion
    }
    for (const m of t.missions ?? []) {
      if (m.planning) {
        const job = jobs.get(m.planning)
        if (!job || !['queued', 'sent'].includes(job.phase)) {
          logEvent(
            m,
            'error',
            job?.phase === 'received' ? '计划未导入，请核对主控返回格式' : '规划中断，请核对原会话后再试',
          )
          delete m.planning
          // Never re-dispatch an interrupted request. Show both the original
          // and the additions for review, even after a process restart.
          if (m.followup) {
            m.pending = [m.pending, m.followup.text].filter(Boolean).join('\n')
            delete m.followup
          }
        }
      }
      const old = priorMissions.get(m.id)
      // Preserve legacy acceptances on the initial backfill. Once the owner
      // has accepted an explicit version, later results require a new review.
      if (m.accepted && m.deliveryVersion) {
        m.acceptedVersion ??= old?.deliveryVersion ?? m.deliveryVersion
        if (m.acceptedVersion !== m.deliveryVersion) {
          m.accepted = false
          delete m.acceptedVersion
        }
      } else if (!m.accepted) delete m.acceptedVersion
      if (old && !!old.accepted !== !!m.accepted)
        logEvent(m, 'review', m.accepted ? '已通过终验' : '重新打开')
      if (old && !!old.archived !== !!m.archived) logEvent(m, 'archive', m.archived ? '已归档' : '恢复归档')
    }
    numberMissions(s, t)
  }
  validateProjectGraph(s)
}
function unavailable(s: State, c: Catalog, t: Team, direct = false) {
  const lead = c.sessions.find((r) => r.id === t.leader && !r.archived && !r.child && r.wid === t.wid)
  if (!lead || !t.members.some((m) => m.sid === t.leader && m.level === 'manage')) return '主控不可用'
  if (lead.unavailable) return lead.unavailable
  if (t.paused || sessionPaused(s, t.leader)) return '已暂停执行'
  if (!direct && t.mode === 'manual') return '手动模式'
  return ''
}
function enqueue(s: State, c: Catalog, t: Team, m: Mission) {
  assertExternal(s, c, t, m)
  const reason = unavailable(s, c, t)
  need(!reason, reason)
  need(
    !m.accepted && !m.archived && !m.dismissed && !m.cancelRequested && !m.planning && m.pending,
    '请先核对待处理需求',
  )
  queuePlan(s, t, m, m.external ? undefined : planApprovalVersion(t))
}
function queuePlan(s: State, t: Team, m: Mission, approval: number | undefined) {
  const id = randomUUID()
  m.planning = id
  delete m.draft
  s.jobs.push({
    id,
    mid: m.id,
    plan: true,
    planApprovalVersion: approval,
    tid: t.id,
    sid: t.leader,
    from: 'user',
    task: '',
    at: Date.now(),
    hop: 1,
    phase: 'queued',
    run: '',
    body: planningPrompt(t, m),
  })
  logEvent(m, 'plan', '已提交主控规划')
}
// Called inside the same serialized write that imports the previous plan.
// The earlier response only covers its own immutable prompt. Additions form
// one new plan, and may never inherit newly granted automatic approval.
export function consumeSupplements(s: State, t: Team, m: Mission) {
  const next = m.followup
  if (!next) return
  delete m.followup
  m.pending = next.text
  if (
    m.external ||
    m.cancelRequested ||
    m.hold ||
    t.leader !== next.leader ||
    t.paused ||
    sessionPaused(s, t.leader) ||
    t.mode === 'manual' ||
    blockedBy(s, m.id)
  ) {
    logEvent(m, 'plan', '补充要求等待确认')
    return
  }
  queuePlan(s, t, m, next.approval)
}
function create(s: State, t: Team, text: string) {
  need(t.bot?.accepting, '主控已暂停接单')
  const m = rootOf(t, addMission(t, text))
  m.pending = text
  logEvent(m, 'request', text)
  numberMissions(s, t)
  return m
}
function supplement(s: State, c: Catalog, t: Team, m: Mission, text: string) {
  need(!m.accepted && !m.archived && !m.dismissed, '需求已关闭，请先重新打开')
  need(!m.cancelRequested, '请先处理取消请求')
  const combined = [m.pending, m.followup?.text, text].filter(Boolean).join('\n')
  need(combined.length <= 12000, '待处理内容过长，请先处理前一条')
  if (m.planning) {
    assertExternal(s, c, t, m)
    const planning = s.jobs.find((j) => j.id === m.planning && j.tid === t.id && j.mid === m.id && j.plan)
    need(
      planning && planning.sid === t.leader && ['queued', 'sent'].includes(planning.phase),
      '正在规划的主控已变化，请核对原需求',
    )
    const reason = unavailable(s, c, t)
    need(!reason, reason)
    if (m.followup) {
      need(m.followup.leader === t.leader, '补充目标已变更，请核对原主控')
      m.followup.text += '\n' + text
    } else m.followup = { text, leader: t.leader, approval: planApprovalVersion(t) }
  } else {
    need(!m.pending, '请先处理待确认内容')
    m.pending = text
  }
  // Only append to the accepted brief once this supplement has passed review.
  // Dismissed external text must not leak into a later plan.
  logEvent(m, 'append', text)
}
export function runDesk(s: State, c: Catalog, q: DeskAction): Result {
  if (q.action === 'botMessage') return addressBot(s, c, q)
  if ((q.action === 'create' || q.action === 'append' || q.action === 'comment') && q.key) {
    const { key } = q
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify([
          q.action,
          q.tid,
          'mid' in q ? q.mid : null,
          q.text,
          'draft' in q && !!q.draft,
          'source' in q ? q.source?.sid : null,
          'source' in q ? q.source?.wid : null,
          q.action === 'comment' ? [q.task, q.deliveryVersion] : null,
        ]),
      )
      .digest('hex')
    const receipt = s.deskReceipts?.find((r) => r.key === key)
    if (receipt) {
      need(receipt.fingerprint === fingerprint && receipt.tid === q.tid, '同一请求不能更换目标或内容')
      if ('source' in q && q.source)
        need(live(c, q.source.sid).wid === q.source.wid, '来源会话已移动，请重新选择')
      rootOf(findTeam(s, q.tid), receipt.mid)
      return { ok: true, id: receipt.mid, note: receipt.note }
    }
    const result = changeDesk(s, c, q)
    if (result.ok && result.id) {
      const receipts = (s.deskReceipts ??= [])
      receipts.push({ key, fingerprint, tid: q.tid, mid: result.id, note: result.note })
      if (receipts.length > 2048) receipts.splice(0, receipts.length - 2048)
    }
    return result
  }
  return changeDesk(s, c, q)
}
function changeDesk(s: State, c: Catalog, q: Exclude<DeskAction, { action: 'botMessage' }>): Result {
  need(s.revision === q.revision, '数据已变化，请刷新后再试')
  if (q.action === 'project') {
    applyProject(s, q.value, c)
    return { ok: true, note: '已更新' }
  }
  const t = findTeam(s, q.tid)
  if (q.action === 'bot') {
    need(
      q.bot.handle !== 'team' && !s.teams.some((x) => x !== t && x.bot?.handle === q.bot.handle),
      'Bot 别名已被占用',
    )
    t.bot = q.bot
    return { ok: true, note: '主控已更新' }
  }
  const source = 'source' in q && q.source
  if (source) need(live(c, source.sid).wid === source.wid, '来源会话已移动，请重新选择')
  const m = q.action === 'create' ? create(s, t, q.text) : rootOf(t, q.mid)
  if (source && q.action === 'create') m.source = { ...source, key: 'desk:' + m.id }
  need(!m.archived, '请先恢复主任务')
  if (q.action === 'comment') {
    const step = need(
      t.tasks.find((a) => a.mission === m.id && a.id === q.task),
      '请重新选择步骤',
    )
    need(
      !m.dismissed &&
        !m.cancelRequested &&
        ['done', 'review'].includes(step.phase) &&
        q.deliveryVersion === step.deliveryVersion,
      '交付版本已变更，请先查看最新结果',
    )
    logEvent(m, 'comment', step.title + ' · v' + step.deliveryVersion + '\n' + q.text, {
      task: step.id,
      version: q.deliveryVersion,
    })
    return { ok: true, id: m.id, note: '批注已保存 · v' + step.deliveryVersion }
  }
  if (q.action === 'resolveCancel') {
    need(m.cancelRequested, '请求已处理')
    if (q.cancel) {
      const steps = t.tasks.filter((a) => a.mission === m.id)
      need(
        !steps.some((a) => ['running', 'waiting', 'unknown'].includes(a.phase)) &&
          !s.jobs.some((j) => j.mid === m.id && j.phase === 'sent'),
        '请先停止或核对运行中的步骤',
      )
      for (const a of steps) if (a.phase !== 'done') settle(s, t, a, 'cancelled', '已取消', false)
      for (const j of s.jobs) if (j.mid === m.id && j.phase === 'queued') j.phase = 'cancelled'
      delete m.pending
      delete m.planning
      delete m.followup
      m.dismissed = true
    }
    delete m.cancelRequested
    logEvent(m, 'cancel', q.cancel ? '已取消需求' : '保留原需求')
    return { ok: true, id: m.id, note: q.cancel ? '已取消需求' : '保留原需求' }
  }
  if (q.action === 'dismiss') {
    need(!m.planning && m.pending, '当前没有待处理请求')
    delete m.pending
    delete m.draft
    m.dismissed = !t.tasks.some((x) => x.mission === m.id)
    logEvent(m, 'dismiss', '已忽略本次请求')
  } else if (q.action === 'create' && q.draft) m.draft = true
  else {
    if (q.action === 'append') {
      if (source)
        need(
          !m.external && m.source?.sid === source.sid && m.source.wid === source.wid,
          '请从原始来源会话补充',
        )
      supplement(s, c, t, m, q.text)
      if (m.planning) return { ok: true, id: m.id, note: m.code + ' · 补充已排队，本轮规划结束后处理' }
    }
    enqueue(s, c, t, m)
  }
  return {
    ok: true,
    id: m.id,
    note: m.code + ' · ' + (m.planning ? '已提交主控规划' : m.draft ? '已存入待办' : '已忽略'),
  }
}
// DSH's ordinary @[label](dsh-session:...) references are read-only. Only
// a leading, canonical single-session reference with an explicit send verb
// addresses its leader. Never look up the target by its editable display name.
export function plainAddress(input: string) {
  const line = input.trim()
  if (line.includes('dsh-session:')) {
    const m =
      /^@\[(?:\\.|[^\\\]\r\n])*\]\(dsh-session:([A-Za-z0-9_-]+)\)\s*(?:发消息|发送消息)\s*[：:]\s*([\s\S]+)$/u.exec(
        line,
      )
    if (!m || m[2]!.includes('dsh-session:')) return
    try {
      const leader: unknown = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8'))
      if (
        typeof leader === 'string' &&
        leader &&
        Buffer.from(JSON.stringify(leader)).toString('base64url') === m[1]
      )
        return { leader, text: m[2]!.trim() }
    } catch {}
    return
  }
  const match = /^@([a-z][a-z0-9_-]{1,31})(?:[：:]|\s)+([\s\S]+)$/i.exec(line)
  if (match) return { handle: match[1]!.toLowerCase(), text: match[2]!.trim() }
}

export function addressBot(
  s: State,
  c: Catalog,
  { sid, key, handle, text, tid, leader }: Extract<DeskAction, { action: 'botMessage' }>,
): Result {
  const source = live(c, sid)
  need(key && key.length <= 256 && text.trim() && text.length <= 5000, '请填写 1–5000 字的消息')
  const seen = s.botReceipts?.find((x) => x.key === key && x.sid === sid)
  const digest = (ids: string[]) => createHash('sha256').update(JSON.stringify(ids)).digest('hex')
  const fingerprint = digest([handle, tid, leader, text])
  if (seen) {
    // Old requests created missions. Never replay one as a new chat message.
    need(
      seen.fingerprint === fingerprint || seen.fingerprint === digest([handle, tid, text]),
      '同一消息不能更换内容或目标',
    )
    return { ok: true, note: seen.note, id: seen.tid }
  }
  const t = need(
    s.teams.find((t) => t.id === tid && t.leader === leader && t.bot?.handle === handle),
    '主控已变更，请重新选择',
  )
  need(sid !== leader, '当前就是主控会话，请直接输入消息')
  need(
    !/^[a-z][a-z0-9]{1,7}-\d+(?=[\s：:]|$)/i.test(text.trim()),
    '主控消息不再查询或追加任务，请前往「Agent 团队」的任务视图',
  )
  const reason = unavailable(s, c, t, true)
  need(!reason, reason)
  // Explicitly replying by number can continue only this source's own work.
  // Ordinary messages and references never become team tasks.
  const append = /^补充\s+([a-z][a-z0-9]{1,7}-\d+)\s*[：:]\s*([\s\S]+)$/i.exec(text.trim())
  if (append) {
    const m = need(
      t.missions?.find(
        (r) =>
          r.code === append[1]!.toUpperCase() &&
          !r.external &&
          r.source?.sid === sid &&
          r.source.wid === source.wid,
      ),
      '请在原始会话中补充，或从团队工作台选择需求',
    )
    const result = runDesk(s, c, {
      action: 'append',
      revision: s.revision,
      tid,
      mid: m.id,
      text: append[2]!.trim(),
      source: { sid, wid: source.wid },
      key: digest(['bot-append', sid, key]),
    })
    const receipts = (s.botReceipts ??= [])
    receipts.push({ sid, key, tid, note: result.note, fingerprint })
    if (receipts.length > 512) receipts.shift()
    return { ...result, id: tid }
  }
  need(t.bot?.accepting, '主控已暂停接收消息')
  // Use the durable dispatcher, not a planning request. It waits for a busy
  // recipient, rechecks the binding, and reconciles in-flight runs on restart.
  s.jobs.push({
    id: randomUUID(),
    botMessage: { sourceWorkspace: source.wid, handle },
    tid,
    sid: leader,
    from: sid,
    task: '',
    body: text.trim(),
    hop: 1,
    at: Date.now(),
    phase: 'queued',
    run: '',
  })
  const note = '消息已排队，回复请查看 @' + handle + ' 的主控会话'
  const receipts = (s.botReceipts ??= [])
  receipts.push({ sid, key, tid, note, fingerprint })
  if (receipts.length > 512) receipts.shift()
  return { ok: true, note, id: tid }
}

// The native @ picker never needs mission titles, message history or keys.
export function directory({ data, sessions, ...catalog }: Snapshot) {
  const leaders = new Map(sessions.map((r) => [r.id, r]))
  return data.teams.flatMap((t) => {
    const leader = leaders.get(t.leader)
    if (!t.bot || !leader || leader.child || leader.archived || leader.wid !== t.wid) return []
    return [
      {
        id: t.id,
        leader: t.leader,
        name: botTitle(t, leader).slice(0, 256),
        bio: t.bot.bio,
        avatar: t.bot.avatar,
        handle: t.bot.handle,
        provider: leader.provider,
        reason:
          unavailable(data, { ...catalog, sessions }, t, true) || (!t.bot.accepting ? '已暂停接收消息' : ''),
      },
    ]
  })
}
export function projectDesk(snapshot: Snapshot, now = Date.now()): Desk {
  const { data: s, sessions } = snapshot
  const rows = new Map(sessions.map((r) => [r.id, r]))
  const dto: Desk = { revision: s.revision, ownerKey: s.ownerKey, bots: [], cards: [], issues: [] }
  const routes = new Map(s.intake?.routes.map((r) => [r.id, r]))
  const sources = new Map(s.intake?.tickets.map((x) => [x.mission, routes.get(x.routeId)?.channel]))
  for (const t of s.teams) {
    const tid = t.id
    const unavailableReason = unavailable(s, snapshot, t)
    const reason = unavailableReason || (!t.bot?.accepting ? '已暂停接单' : '')
    const pending = new Set(t.members.filter((m) => rows.get(m.sid)?.pending).map((m) => m.sid))
    const current = t.tasks.find((a) => a.phase === 'running' || a.recovery?.state === 'assessing')
    const planner = s.jobs.find((j) => j.plan && j.tid === tid && ['sent', 'queued'].includes(j.phase))
    if (t.bot)
      dto.bots.push({
        ...t.bot,
        tid,
        // A leader can stop accepting new work and still finish existing requests.
        available: !unavailableReason,
        reason,
        activity: current
          ? (current.recovery?.state === 'assessing'
              ? '核对 · '
              : current.recovery?.state === 'fixing'
                ? '修复 · '
                : '执行 · ') + current.title
          : planner
            ? '正在规划'
            : pending.size
              ? '等待答复'
              : rows.get(t.leader)?.running
                ? '会话运行中'
                : '',
      })
    if (openRoles(t).length)
      dto.issues.push({ tid, mid: '', task: '', sid: t.leader, reason: '待补员', at: t.chatAt ?? 0 })
    for (const m of missionsOf(t)) {
      const mid = m.id
      const issue = (reason: string, task = '', sid = t.leader, at = m.created, taskTitle?: string) =>
        dto.issues.push({ tid, mid, task, taskTitle, sid, reason, at })
      // Deduplicate only known, identical blockers inside this mission. Never
      // combine native questions, uncertain writes or user approval decisions.
      const grouped = new Map<string, { row: Desk['issues'][number]; count: number }>()
      const offset = dto.issues.length
      const waiting = blockedBy(s, mid)
      const deliveredLegacy = mid === historical && m.ready
      const closed = m.archived || m.accepted || m.dismissed || deliveredLegacy
      let at = m.events?.at(-1)?.at ?? m.created,
        tokens = m.planningTokens ?? 0
      let activity = waiting || (m.planning ? '主控规划中' : '')
      for (const a of m.steps) {
        at = Math.max(at, a.created, a.started, a.history?.at(-1)?.ended ?? 0)
        for (const h of a.history ?? []) tokens += h.tokens
        if (closed) continue
        const row = rows.get(a.routed ?? a.sid)
        const stalled =
          a.phase === 'running' && row && !row.running && !row.pending && now - a.started > 1200000
        const owner = a.recovery?.state === 'assessing' ? a.recovery.owner : ''
        if (
          owner &&
          pending.has(owner) &&
          s.jobs.some((j) => j.id === a.recovery?.job && j.phase === 'sent')
        ) {
          issue('等待答复', a.id, owner, a.recovery!.at, a.title)
          pending.delete(owner)
        }
        const why =
          a.phase === 'ready' && a.approved && row?.unavailable
            ? row.unavailable
            : actionableTask(t, a)
              ? '待补员'
              : a.phase === 'unknown'
                ? '结果需核对'
                : a.phase === 'failed' || (a.phase === 'cancelled' && a.recovery?.handoff)
                  ? a.failureHint?.split(/[，。]/, 1)[0] || a.recovery?.handoff || '执行失败'
                  : a.phase === 'waiting'
                    ? '等待答复'
                    : a.phase === 'review' && a.review !== 'agent'
                      ? '待验收'
                      : stalled
                        ? '长时间空闲，请核对进度'
                        : !a.approved && ['ready', 'blocked'].includes(a.phase)
                          ? '待批准计划'
                          : ''
        if (why) {
          if (a.phase === 'waiting') pending.delete(a.sid)
          const cause =
            a.phase === 'ready' && row?.unavailable
              ? row.unavailable
              : a.phase === 'failed'
                ? a.failureHint ||
                  (a.note === '执行失败' && a.result) ||
                  (a.recovery?.handoff && [
                    a.recovery.reason,
                    a.recovery.handoff,
                    a.recovery.feedback,
                    a.result || a.history?.at(-1)?.result,
                  ])
                : ''
          // DSH can retire a blank session after a failed login. The original
          // member still identifies the account even after its row is gone.
          const provider = row?.provider || t.members.find((member) => member.sid === a.sid)?.provider
          const key = cause && provider !== undefined ? JSON.stringify([provider, cause]) : ''
          const prior = grouped.get(key)
          const ended = a.history?.at(-1)?.ended || a.started || a.created
          if (prior) {
            // Open the whole request so that all affected steps are visible.
            prior.row.task = ''
            prior.row.sid = ''
            prior.row.taskTitle = '同一问题影响 ' + ++prior.count + ' 个步骤'
            prior.row.at = Math.max(prior.row.at, ended)
          } else {
            issue(why, a.id, a.routed ?? a.sid, ended, a.title)
            if (key) grouped.set(key, { row: dto.issues.at(-1)!, count: 1 })
          }
        }
        if (!activity && owner) activity = a.recovery!.label + ' 正在核对 · ' + a.title
        if (!activity && a.recovery?.state === 'fixing') activity = '修复中 · ' + a.title
        if (!activity && ['running', 'waiting', 'review'].includes(a.phase)) activity = a.title
      }
      if (!closed) {
        const job = m.planning && s.jobs.find((x) => x.id === m.planning)
        if (job && job.phase === 'sent' && rows.get(job.routed ?? job.sid)?.pending) {
          issue('等待答复', '', job.routed ?? job.sid, job.at)
          pending.delete(job.sid)
        }
        if (m.cancelRequested) issue('来源请求取消')
        if (m.pending && !m.planning && !m.draft)
          issue(m.events?.at(-1)?.kind === 'error' ? '规划需核对' : '待确认需求')
        else if (m.hold) issue('待确认范围')
        else if (m.status === '待终验') issue('待终验')
        if (waiting.includes('需处理')) issue(waiting)
        if (!m.draft && (reason === '主控不可用' || (m.planning && rows.get(t.leader)?.unavailable)))
          issue(reason)
      }
      const why = dto.issues[offset]?.reason ?? ''
      if (!activity && m.planning) activity = waiting || '正在规划'
      if (!activity && m.steps.length && !closed)
        activity = m.steps.find((a) => a.phase === 'ready')?.title ?? ''
      const group: Card['group'] =
        m.archived || m.dismissed
          ? 'archived'
          : m.accepted || deliveredLegacy
            ? 'done'
            : why
              ? 'attention'
              : m.planning ||
                  m.steps.some(
                    (a) =>
                      ['running', 'review', 'done'].includes(a.phase) ||
                      a.recovery?.state === 'assessing' ||
                      a.recovery?.state === 'fixing',
                  )
                ? 'running'
                : 'todo'
      dto.cards.push({
        tid,
        mid,
        code: m.code ?? '',
        title: m.title,
        project: s.projects?.items.find((p) => p.id === m.project)?.name ?? '',
        source: sources.get(mid) ?? (m.external ? '外部' : 'DSH'),
        created: m.created,
        at: m.acceptedAt ?? at,
        deliveryVersion: m.steps.some(
          (a) => a.deliveryVersion === m.deliveryVersion && ['done', 'review'].includes(a.phase),
        )
          ? m.deliveryVersion
          : undefined,
        startedAt:
          m.steps.find((a) => a.phase === 'running')?.started ||
          m.steps.find((a) => a.recovery?.state === 'assessing')?.recovery?.at ||
          (m.planning ? s.jobs.find((j) => j.id === m.planning && j.phase === 'sent')?.at : undefined),
        done: m.done,
        total: m.units.length,
        status: m.status,
        group,
        reason: why,
        activity: activity || (why ? '' : m.status),
        pending: !!m.pending,
        tokens,
      })
    }
    for (const sid of pending) dto.issues.push({ tid, mid: '', task: '', sid, reason: '会话等待答复', at: 0 })
  }
  // Several teams can share a native DSH session. A question with a known
  // task takes precedence over every team's generic session reminder.
  const claimed = new Set(dto.issues.filter((i) => i.mid && i.reason === '等待答复').map((i) => i.sid))
  dto.issues = dto.issues.filter((i) => {
    if (i.mid) return true
    if (claimed.has(i.sid)) return false
    claimed.add(i.sid)
    return true
  })
  return dto
}
