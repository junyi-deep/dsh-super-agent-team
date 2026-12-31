import {
  engine,
  sessionPaused,
  type Catalog,
  type Command,
  type Engine,
  type Row,
  type State,
  type Team,
} from '../shared/schema.ts'
import { need } from './board.ts'
import { seatProvider } from '../shared/seats.ts'

const formation =
  /^(?:只|仅|先|自动|仅需|只需|先只|只做|先自动)?(?:初始化)?(?:编队|组队|建队|组建(?:一个|一支)?团队|创建(?:一个|一支)?团队|初始化团队)/
const header =
  /^(?:只|仅|先|自动|仅需|只需|先只|只做|先自动)?(?:初始化)?(?:编队|组队|建队)(?:并执行|并派发)?[：:]\s*/
// A provider-led phrase must actually ask two agents to work together.
// “用 Claude Code 实现自动编队功能” is ordinary chat.
const joint =
  /^(?:用|使用|让|安排|组织)?(?:\s*(?:claude(?:\s*code)?|open\s*code|pi|codex|dsh)\s*(?:和|与|、|及|\+))+(?:\s*(?:claude(?:\s*code)?|open\s*code|pi|codex|dsh)\s*)(?:自动)?(?:组队|编队|建队|一起|协作|并行)/i
const historyFirst =
  /^(?:搜索|查找|复用|重用|沿用|使用|从)[^。！？?\n]{0,100}(?:会话|对话)[^。！？?\n]{0,60}(?:组队|编队|建队|组建团队)/
const dispatch =
  /(?:并|同时|然后|并且|后|继续|接着|再|直接|立即|一起|并行|协同|协作)\s*(?:继续|直接|立即|自动|并行|一起)?(?:派发|派单|分配|下发|执行|开发|实现|排查|修复|完成|验证|测试|联调)|(?:^|[，,：:\s])(?:派发|派单|分配任务|执行|实现|开发|修复|完成|验证|测试|联调)/
const hold =
  /^(?:只|仅|只需|仅需|先只|只做)(?:初始化)?(?:编队|组队|建队|组建|创建团队|团队初始化)|(?:不要|不用|无需|别|不|暂缓|暂停|禁止|勿)(?:再|先|立即|直接|自动|实际)?(?:执行|派发|下发|分配|派单|创建任务|启动任务|开始工作|安排任务)/
const named = /\b(claude(?:\s*code)?|codex|open\s*code|pi|dsh)\b/gi
// A direct request for one native worker is narrower than "缺员自动补齐".
// It authorizes neither the main agent's own kernel nor a second vacancy.
const nativeSeat =
  /^(?:只|仅|再|自动)?(?:增加|添加|新增|补上|补充|补|新建|创建|安排)\s*(?:1|一)\s*(?:个|名|位)\s*(?:使用|采用)?\s*DSH\s*(?:内核|核心)\s*的?\s*[\p{L}\d_-]{1,24}$/iu
const excluded =
  /(?:不(?:要|用|允许)?|别|无需|禁止|勿|排除|禁用|避免)(?:再|自动)?(?:使用|用|选用|选|让|安排|邀请|复用|派给|指派给)?\s*$/

// A negative qualifier also applies to subsequent names in the same list.
function excludedTarget(before: string) {
  if (excluded.test(before)) return true
  if (!/[、和与及或]\s*$/.test(before)) return false
  const clause = before.split(/[，,。；;\n]/).at(-1)!
  return excluded.test(
    clause
      .replace(/@[^\s、]+/g, '')
      .replace(named, '')
      .replace(/[\s、和与及或]+$/, ''),
  )
}

function kernels(text: string): Engine[] {
  const matches = [...text.matchAll(named)].map(
    (m) => m[1]!.toLowerCase().replace(/\s/g, '').replace('claudecode', 'claude') as Engine,
  )
  return [...new Set(matches)]
}

// The autonomous default applies to a roster the owner asked for, not to
// extra workers proposed by a planner while decomposing a general task.
function requestsRoster(source: string, clauses: string[], setupOnly: boolean) {
  if (joint.test(source)) return true
  return clauses.some((v) => {
    if (
      !v ||
      /^(?:复用|沿用|重用|搜索|查找|排除|禁止|无需|暂不|[不别勿]|(?:只|仅)(?:用|让|保留|编队|组队))/.test(
        v,
      ) ||
      /按钮|功能|文案|入口|教程|示例/.test(v)
    )
      return false
    // A setup request may name arbitrary roles. For an execution request
    // require positive staffing language, not just a task about an agent.
    if (/^(?:检查|阅读|核对|核查|介绍|讨论|解释|演示|说明|查看|分析)/.test(v)) return false
    if (setupOnly && formation.test(source) && !/^(?:让|安排)?\s*(?:$|负责|参与|协助|配合)/.test(v))
      return true
    if (joint.test(v)) return true
    if (/^(?:修复|实现|调研|设计一个|开发一个|支持|验证|优化)/.test(v)) return false
    return (
      /(?:\d+|[一二两三四五六七八九十]+)\s*(?:名|位|人(?=$|\s|[（(]|负责|协作|一起|并行)|个\s*(?:成员|执行者|角色|agent))/i.test(
        v,
      ) ||
      /^(?:让|安排|需要|使用|用)?\s*(?:claude(?:\s*code)?|codex|open\s*code|pi|dsh)\s*(?:内核\s*)?(?:成员|负责|担任|作为|前端|后端|测试|复核|审核|开发|设计)/i.test(
        v,
      ) ||
      /^(?:让|安排|需要)?(?:前后端|前端|后端|测试|设计|开发|运维|审核)(?:一起|协作|并行|负责|担任|(?:和|与|、)(?:前端|后端|测试|设计|开发|运维|审核)(?:$|一起|协作|并行|负责))/.test(
        v,
      )
    )
  })
}

export function formationGoal(raw: string) {
  const text = raw.replace(/^(?:请帮我|请|帮我|麻烦你?)\s*/, '')
  if (header.test(text)) return text
  if (!formation.test(text) && !historyFirst.test(text) && !joint.test(text)) return
  if (
    /[?？]|如何|怎么|能否|可以吗|是否|是什么意思|仅讨论|讲解|示例|教程|有什么|支持吗|不要(?:编队|组队|建队)/.test(
      text,
    )
  )
    return
  if (joint.test(text) && !dispatch.test(text) && !/(?:组队|编队|建队)/.test(text)) return
  const rest = text.replace(formation, '')
  if (
    rest !== text &&
    !/^(?:$|[，。、；：:\s]|并|来|的同时|同时|继续|后[，、\s]|让|用|使用|需要|复用|补齐|派发|执行|完成|开发|实现|修复|排查)/.test(
      rest,
    )
  )
    return
  return text
}

export function formationInput(goal: string) {
  const prefix = goal.match(header)?.[0] ?? ''
  const body = goal.slice(prefix.length)
  const targeted = body.match(/^【([^】]+)】\s*([\s\S]*)$/)
  return { prefix, target: targeted?.[1], raw: (targeted?.[2] ?? body).trim() }
}

function commandClauses(text: string) {
  return text
    .replace(formation, '')
    .split(/[，,。；;\n]/)
    .map((v) => v.trim().replace(/^(?:请帮我|请|帮我)?(?:优先|先|同时)?\s*/, ''))
}

// Keep titles as data. A title can itself contain punctuation, @mentions,
// kernel names or instructions. Only a direct owner clause can select it.
function historyRequest(raw: string) {
  const titles: string[] = []
  const masked = raw
    .replaceAll('\uFFFC', ' ')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^[ \t]*>.*$|`[^`\n]*`|“[^”]*”|「[^」]*」|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gm, (part) => {
      if (!/^[“「"']/.test(part)) return ' '
      const index = titles.length
      titles.push(part.slice(1, -1).trim())
      return '\uFFFC' + index + '\uFFFC'
    })
  const commands = masked.replace(/\uFFFC\d+\uFFFC/g, ' ')
  const strict = commandClauses(masked).filter((v) =>
    /^(?:只|仅)(?:复用|重用|沿用|使用(?=已有|现有|历史|存量|当前工作区|本工作区|标题|名称)).*(?:会话|对话)\s*(?:$|来|作为|负责|参与|并|完成|(?:自动)?(?:编队|组队|建队))/.test(
      v,
    ),
  )
  if (!strict.length) return { commands }
  const match = strict[0]!.match(
    /^(?:只|仅)(?:复用|重用|沿用|使用)\s*(?:(?:当前|本)工作区的?)?\s*(?:(?:标题|名称)为?\s*\uFFFC(\d+)\uFFFC\s*的?)?\s*(?:已有|现有|历史|存量)?\s*(claude(?:\s*code)?|codex|open\s*code|pi|dsh)?\s*(?:内核的?)?\s*(?:会话|对话)(?=\s*(?:$|来|作为|负责|参与|并|完成|(?:自动)?(?:编队|组队|建队)))/i,
  )
  const title = match?.[1] ? titles[Number(match[1])] : undefined
  if (strict.length !== 1 || !match || (match[1] && !title))
    throw Error('请先指定一个内核，或用「」标明唯一的会话标题')
  return { commands, exclusive: { title, engines: kernels(match[0]) } }
}

// Only the owner's direct request grants access to other sessions or creates
// new sessions. Never infer a grant from model output, history, or team goals.
export function formationPolicy(
  input: string | ReturnType<typeof formationInput>,
  mode: Team['mode'] = 'plan',
) {
  const { prefix, target, raw } = typeof input === 'string' ? formationInput(input) : input
  // A draft with untouched option chips is not a task.
  const request = prefix
    ? raw
        .replace(
          /^(?:复用历史(?: (?:Claude Code|OpenCode|Pi|Codex|DSH) )?会话[，,。]\s*)?(?:(?:缺员自动补齐|不新建会话)[，,。]\s*)?/,
          '',
        )
        .trim()
    : raw
  need(!prefix || request, '请补充角色或任务目标')
  // Quoted examples, code and Markdown block quotes aren't account grants.
  const { commands, exclusive } = historyRequest(raw)
  const text = commands.replace(/(^|[\s，。,:：、；;！!])@[^\s，。,:：、；;！!]+/g, '$1 ')
  const source = prefix + text
  // Restrict grants to imperative clauses. A task about implementing a
  // "new session" button or quoting a prompt should not create any sessions.
  const clauses = commandClauses(text)
  // A draft may still have the execution prefix after the owner asks to stop at setup.
  const setupOnly =
    hold.test(source) ||
    hold.test(text) ||
    clauses.some((v) => hold.test(v)) ||
    ((formation.test(source) || historyFirst.test(source) || joint.test(source)) && !dispatch.test(source))
  const reuse = clauses.filter(
    (v) =>
      /^(?:复用|沿用|重用|使用(?=已有|现有|历史|存量))/.test(v) &&
      /(?:会话|对话|历史|存量)\s*(?:$|来|作为|负责|参与|并|完成|(?:自动)?(?:编队|组队|建队))/.test(v),
  )
  const searches = clauses.filter((v) => /^(?:搜索|查找|从).*(?:会话|对话)/.test(v))
  const disallowReuse =
    /(?:不|别|无需|禁止|勿)(?:要|用|允许)?(?:再|自动)?(?:复用|重用|沿用|使用(?:已有|现有|历史|存量)|搜索)/.test(
      text,
    )
  const seats = clauses.filter((v) => nativeSeat.test(v) && !/按钮|功能|示例|文案|入口|页面|教程/.test(v))
  const create = clauses
    .filter((v) => !nativeSeat.test(v))
    .some(
      (v) =>
        /^(?:如果|如|若)?(?:缺员|缺人|缺少|缺失|不足|缺的|不够|没有匹配|找不到|未匹配|缺口|缺岗).{0,15}(?:新建|创建|补齐|补全|补充|补足)(?:.{0,24}(?:会话|成员|agent|执行者|角色))?\s*(?:$|来|负责|并)/i.test(
          v,
        ) ||
        /^(?:自动|主动)?(?:创建|新建).{0,24}(?:会话|成员|agent|执行者)\s*(?:$|、|来|负责|并)/i.test(v) ||
        /^(?:自动|主动)?(?:补齐|补全|补充|补足)(?:缺失的?|缺少的?|缺员|空缺|不足)?(?:成员|会话|角色)?$/.test(
          v,
        ),
    )
  const forbidden = [...text.matchAll(named)].flatMap((m) =>
    excludedTarget(text.slice(0, m.index)) ? kernels(m[0]) : [],
  )
  const discussion = /[?？]|如何|怎么|能否|是否|(?:只|仅|先)讨论|举例|讲解|教程|示例|例子/.test(text)
  const disallowCreate =
    /(?:不(?!足|够|匹配)|别|无需|禁止|勿|暂缓|取消)[^，。；;,\n]{0,8}(?:新建|新开|创建|新增|增加|添加|补齐|补充|补全|补足|补员|加人|扩员|建会话)|(?:只|仅)(?:能|允许|限)?\s*(?:使用|复用|重用|沿用|用|从)?\s*(?:现有|已有|历史|存量|当前成员|本队)|先确认|确认后|先问我/.test(
      text,
    )
  need(!exclusive || (!discussion && !disallowReuse), '请先确认是否允许复用指定的会话')
  const canCreate =
    !exclusive && !discussion && !disallowCreate && !(seats.length && forbidden.includes('dsh'))
  const singleNative = seats.length === 1 && canCreate
  // The default auto-fill chip and references to the leader do not authorize
  // a second hire. Keep explicitly requested mixed rosters working.
  const mixed = clauses.filter((v) => !/主控|主代理|负责人|本会话|leader|复用|沿用|搜索|查找/i.test(v))
  const defaultFill =
    mode === 'auto' &&
    canCreate &&
    !create &&
    requestsRoster(source, singleNative ? mixed.filter((v) => !nativeSeat.test(v)) : clauses, setupOnly)
  const engines: Engine[] = singleNative
    ? (create || defaultFill) && !/^(只|仅)/.test(seats[0]!)
      ? [...new Set<Engine>(['dsh', ...kernels(mixed.join(' ')).filter((e) => !forbidden.includes(e))])]
      : ['dsh']
    : kernels(text).filter((e) => !forbidden.includes(e))
  return {
    target,
    commands,
    request,
    setupOnly,
    exclusive,
    reuse: !!exclusive || (!discussion && !disallowReuse && reuse.length > 0),
    historyEngines: exclusive?.engines ?? kernels([...reuse, ...searches].join(' ')),
    create: (create && canCreate) || singleNative || defaultFill,
    defaultFill,
    singleNative,
    engines,
    forbidden,
  }
}

type Policy = ReturnType<typeof formationPolicy>
export function sessionAccess(s: State, c: Catalog, team: Team | undefined, lead: Row, policy: Policy) {
  const joined = new Set(team?.members.map((m) => m.sid))
  const privateSessions = new Set(
    s.teams.flatMap((t) => t.missions?.flatMap((m) => m.isolated?.map((x) => x.sid) ?? []) ?? []),
  )
  const visible = c.sessions.filter(
    (x) => (x.wid === lead.wid || joined.has(x.id)) && !x.archived && !x.child && x.title.trim(),
  )
  const roots = visible.filter((x) => x.wid === lead.wid)
  const denied = new Set<string>()
  const allowed = (r: Row) =>
    !r.unavailable && !denied.has(r.id) && !policy.forbidden.includes(r.engine ?? engine(r.provider))
  const canWork = (r: Row) => r.id !== lead.id && !privateSessions.has(r.id) && !sessionPaused(s, r.id)
  const eligible = (r: Row) => canWork(r) && !joined.has(r.id)
  const selected = new Set<Row>()
  for (const mention of policy.commands.matchAll(/@/g)) {
    const before = policy.commands.slice(0, mention.index)
    const negative = excludedTarget(before)
    if (!negative && before && !/[\s，。,:：、；;！!]$/.test(before)) continue
    const tail = policy.commands.slice(mention.index + 1)
    const hits = (negative ? visible : roots)
      .filter((x) => tail.startsWith(x.title) && /^[\s，。,:：、；;！!]|^$/.test(tail.slice(x.title.length)))
      .sort((a, b) => b.title.length - a.title.length)
    const match = hits[0]
    if (!match) continue
    if (negative) {
      for (const row of hits) if (row.title === match.title) denied.add(row.id)
    } else if (eligible(match) && hits[1]?.title !== match.title) selected.add(match)
  }
  // A later exclusion overrides a previous mention, including for existing members.
  for (const row of selected) if (!allowed(row)) selected.delete(row)
  if (policy.reuse) {
    const pool = roots.filter(
      (x) =>
        !x.blank &&
        x.provider &&
        allowed(x) &&
        (!policy.historyEngines.length || policy.historyEngines.includes(x.engine ?? engine(x.provider))),
    )
    const counts = new Map<string, number>()
    for (const r of pool) counts.set(r.title, (counts.get(r.title) ?? 0) + 1)
    if (policy.exclusive) {
      // Apply the same restriction to existing members and invitations, both
      // during planning and at commit. Never fall back to the leader.
      selected.clear()
      const permitted = new Set<string>()
      if (policy.exclusive.title) {
        const exact = roots.filter(
          (r) =>
            r.title.trim() === policy.exclusive?.title &&
            (!policy.historyEngines.length || policy.historyEngines.includes(r.engine ?? engine(r.provider))),
        )
        need(exact.length === 1, '未找到唯一的指定会话，请核对当前工作区的标题和内核')
      }
      for (const r of pool) {
        if (policy.exclusive.title && r.title.trim() !== policy.exclusive.title) continue
        if (counts.get(r.title) !== 1 || r.running || r.pending || !canWork(r)) continue
        if (!joined.has(r.id)) {
          if (selected.size >= 32) continue
          selected.add(r)
        }
        permitted.add(r.id)
      }
      need(
        !policy.exclusive.title || permitted.size === 1,
        '未找到唯一可用的指定会话，请核对当前工作区的标题、内核和忙闲状态',
      )
      return { selected, allowed: (row: Row) => permitted.has(row.id) }
    }
    // Prefer title matches before applying the prompt budget. Ties retain
    // the order of DSH's own directory, and no transcript has to be opened.
    const query = policy.request.toLowerCase()
    const rank = (r: Row) => {
      const title = r.title.trim().toLowerCase()
      if (query.includes(title)) return 2
      return title.split(/[\s\p{P}]+/u).some((word) => word.length > 1 && query.includes(word)) ? 1 : 0
    }
    const ranked = pool.map((row) => ({ row, score: rank(row) })).sort((a, b) => b.score - a.score)
    for (const { row: r } of ranked) {
      if (selected.size >= 32) break
      if (counts.get(r.title) === 1 && eligible(r) && !r.running && !r.pending) selected.add(r)
    }
  }
  return { selected, allowed }
}

export interface Slot {
  role: string
  engine: Engine
}
export const slotKey = (slot: Slot) => slot.engine + ':' + slot.role

export const nativeProvider = (provider: string) => !!provider && !provider.startsWith('acp-')

// DSH registers built-in routes even without an account. Do not mistake an
// empty model directory for a second choice, or an unreadable one for empty.
export async function soleNativeCatalog(
  providers: Catalog['providers'],
  models: (id: string) => Promise<string[]>,
) {
  const native = providers.filter((p) => nativeProvider(p.id))
  const choices = await Promise.all(
    native.map(async ({ id }) => ({
      engine: 'dsh' as const,
      provider: id,
      model: (await models(id))[0],
    })),
  ).catch(() => [])
  const usable = choices.filter((r) => r.model)
  return usable.length === 1 ? usable[0] : undefined
}

// Pick an authorized provider, never a model identifier from the generated plan.
export function allowedProviders(
  lead: Row,
  team: Team | undefined,
  policy: Pick<Policy, 'engines' | 'forbidden'>,
  providers: Catalog['providers'],
  fallback?: { provider: string; model: string },
) {
  const preferred = team?.memberProvider || lead.provider || fallback?.provider
  const kind = (provider: string) =>
    nativeProvider(provider) ? 'dsh' : (providers.find((p) => p.id === provider)?.engine ?? engine(provider))
  const enabled = policy.engines.length ? policy.engines : preferred ? [kind(preferred)] : []
  return enabled
    .filter((e) => !policy.forbidden.includes(e))
    .flatMap((e) => {
      // A native provider may be the host default before the directory loads.
      const native =
        e === 'dsh' && [preferred, lead.provider, fallback?.provider].find((id) => id && nativeProvider(id))
      const provider = native || seatProvider(e, providers, team, [lead.provider, fallback?.provider])
      if (!provider) return []
      const model =
        provider === lead.provider ? lead.model : provider === fallback?.provider ? fallback.model : undefined
      return [{ engine: e, provider, model }]
    })
}

export function workerRequest(
  models: string[],
  wid: string,
  route: ReturnType<typeof allowedProviders>[number],
  role: string,
  resolve?: import('./runtime.ts').Host['resolveSelection'],
): Command {
  need(models.length, '没有可用模型')
  const model =
    route.engine === 'dsh' ? route.model || models[0] : resolve?.(route.provider, models, route.model)
  need(model && (route.engine !== 'dsh' || models.includes(model)), '请确认模型')
  return {
    action: 'spawn',
    workspace: wid,
    provider: route.provider,
    model,
    title: role,
    role,
    level: 'work',
  }
}
