import { useCallback, useEffect, useRef, useState } from 'react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import { engine } from '../shared/schema.ts'
import type {
  Candidate,
  ParallelRequest,
  ParallelResult,
  ParallelRun,
  Repository,
} from '../shared/parallel.ts'
import { Action, Disclosure } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { agentModelLabel, kernelName, modelChoices } from './kernels.ts'
import type { TeamRemote } from '../shared/remote.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

type Props = { remote: TeamRemote; catalog: () => Promise<RemoteResult<ModelCatalog>>; open: (sid: string) => void }
type Request = (q: ParallelRequest) => Promise<ParallelResult | undefined>
type Decision = {
  title: string
  description: string
  files?: string[]
  confirm: string
  partial?: boolean
  perform: (files: string[]) => void
}
const status = {
  preparing: '准备中',
  running: '执行中',
  completed: '已完成',
  cancelled: '已停止',
  failed: '执行失败',
  unknown: '待核对',
  removed: '已清理',
}
const glyph = {
  preparing: 'blocked',
  running: 'running',
  completed: 'check',
  cancelled: 'cancelled',
  failed: 'failed',
  unknown: 'unknown',
  removed: 'remove',
} as const
const active = (c: Candidate) => c.status === 'preparing' || c.status === 'running'
const name = (c: Candidate) =>
  kernelName(c.provider) + ' · ' + (agentModelLabel(c.provider, c.model) || c.model)
const repoName = (repo: Repository) => repo.folder || repo.path.split(/[\\/]/).at(-1) || repo.path
function Confirmation({ decision, close }: { decision: Decision; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [selected, check] = useState(decision.files ?? [])
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    el.querySelector('button')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      className="sat-parallel-dialog"
      aria-label={decision.title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <h3>{decision.title}</h3>
      <p>{decision.description}</p>
      {!!decision.files?.length && (
        <ul>
          {decision.files.map((f) => (
            <li key={f}>
              {decision.partial ? (
                <label className="sat-check">
                  <input
                    type="checkbox"
                    checked={selected.includes(f)}
                    onChange={(e) =>
                      check(
                        e.currentTarget.checked ? [...selected, f] : selected.filter((name) => name !== f),
                      )
                    }
                  />
                  {f}
                </label>
              ) : (
                f
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="sat-parallel-row">
        <button type="button" onClick={close}>
          取消
        </button>
        <button
          type="button"
          className="main"
          disabled={decision.partial && !selected.length}
          onClick={() => {
            close()
            decision.perform(selected)
          }}
        >
          {decision.confirm}
        </button>
      </div>
    </dialog>
  )
}

export function ParallelPanel({ remote, catalog, open }: Props) {
  const [data, setData] = useState<ParallelResult>()
  const [busy, setBusy] = useState<ParallelRequest['action']>()
  const [message, setMessage] = useState({ error: false, text: '' })
  const [current, setCurrent] = useState<string>()
  const [creating, create] = useState(false)
  const [decision, ask] = useState<Decision>()
  const requestId = useRef(0)
  const sending = useRef(false)
  const request = useCallback(
    async (q: ParallelRequest, silent = false) => {
      if (sending.current) return
      const id = ++requestId.current
      if (!silent) {
        sending.current = true
        setBusy(q.action)
        setMessage({ error: false, text: '' })
      }
      try {
        const response = await remote.parallel(q)
        if (id !== requestId.current) return
        if (!response.ok) throw new Error()
        const result = response.value
        setData({ ...result, review: undefined, removal: undefined })
        if (!silent || !result.ok) setMessage({ error: !result.ok, text: result.note })
        if (result.ok) return result
      } catch {
        if (id === requestId.current) setMessage({ error: true, text: '无法连接并行方案服务，请刷新后重试' })
      } finally {
        if (!silent) {
          sending.current = false
          setBusy(undefined)
        }
      }
    },
    [remote],
  )
  useEffect(() => {
    void request({ action: 'list' })
  }, [request])
  const pending = data?.runs.some((group) => group.candidates.some(active))
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!pending) return
    const timer = setInterval(() => {
      if (!document.hidden && panel.current?.getClientRects().length) void request({ action: 'list' }, true)
    }, 3000)
    return () => clearInterval(timer)
  }, [request, pending])
  const run = data?.runs.find((group) => group.id === current) ?? data?.runs[0]
  return (
    <section className="sat-parallel" aria-label="并行方案" ref={panel} aria-busy={!!busy}>
      <div className="sat-parallel-row">
        {run && data ? (
          <div className="sat-parallel-grow">
            <Choice
              label="查看并行记录"
              value={run.id}
              disabled={!!busy}
              onChange={(id) => {
                setCurrent(id)
                create(false)
                setMessage({ error: false, text: '' })
              }}
              items={data.runs.map((group) => ({
                id: group.id,
                label:
                  new Date(group.created).toLocaleString('zh-CN', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  }) +
                  ' · ' +
                  group.prompt.replace(/\s+/g, ' ').slice(0, 100),
              }))}
            />
          </div>
        ) : (
          <strong className="sat-parallel-grow">同一需求，独立运行</strong>
        )}
        {run && (
          <Action
            type="button"
            title={creating ? '返回当前方案' : '为同一个需求创建多个隔离会话'}
            disabled={!!busy}
            onClick={() => create(!creating)}
          >
            <Glyph name={creating ? 'close' : 'plus'} />
            {creating ? '收起' : '新建'}
          </Action>
        )}
        <IconAction
          name="refresh"
          label="刷新方案与工作区列表"
          disabled={!!busy}
          onClick={() => void request({ action: 'list' })}
        />
      </div>
      <div
        role={message.error ? 'alert' : 'status'}
        className={message.error ? 'sat-parallel-error' : 'sat-parallel-info'}
      >
        {busy
          ? busy === 'start'
            ? '正在创建独立工作树并启动会话…'
            : busy === 'review'
              ? '正在对比文件…'
              : '正在处理…'
          : message.text}
      </div>
      {data && (creating || !run) && (
        <Launch
          workspaces={data.workspaces}
          catalog={catalog}
          busy={!!busy}
          start={async (q) => {
            const result = await request(q)
            if (result) {
              setCurrent(result.runs[0]?.id)
              create(false)
            }
          }}
        />
      )}
      {run && !creating && <Comparison key={run.id} {...{ run, request, open, ask }} busy={!!busy} />}
      {decision && <Confirmation decision={decision} close={() => ask(undefined)} />}
    </section>
  )
}

function Launch({
  workspaces,
  catalog,
  busy,
  start,
}: {
  workspaces: ParallelResult['workspaces']
  catalog: Props['catalog']
  busy: boolean
  start: (q: Extract<ParallelRequest, { action: 'start' }>) => void
}) {
  const [models, setModels] = useState<ModelCatalog>()
  const [failed, fail] = useState(false)
  const [reload, refresh] = useState(0)
  const [prompt, write] = useState('')
  const [dirs, setDirs] = useState<string[]>([''])
  const [targets, setTargets] = useState(['', ''])
  useEffect(() => {
    let live = true
    fail(false)
    void catalog()
      .then((res) => {
        if (!live) return
        if (res.ok) {
          const model = modelChoices(res.value.groups).find(
            (m) => m.model === res.value.default.model && m.provider === res.value.default.provider,
          )
          setModels(res.value)
          if (model) setTargets((old) => (old[0] ? old : [model.id, ...old.slice(1)]))
        } else fail(true)
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [catalog, reload])
  const choices = modelChoices(models?.groups ?? [])
  const selected = targets.flatMap((id) =>
    choices.filter((m) => m.id === id).map(({ provider, model }) => ({ provider, model })),
  )
  const valid =
    selected.length === targets.length &&
    dirs.every((d) => workspaces.some((w) => w.id === d)) &&
    !!prompt.trim()
  return (
    <form
      className="sat-parallel-launch"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && !busy) start({ action: 'start', prompt, workspaces: dirs, targets: selected })
      }}
    >
      <textarea
        rows={3}
        aria-label="共同需求"
        placeholder="希望几个方案各自完成什么？"
        required
        disabled={busy}
        maxLength={12000}
        value={prompt}
        onChange={(e) => write(e.currentTarget.value)}
      />
      <div className="sat-parallel-split">
        <section>
          <div className="sat-parallel-row">
            <strong className="sat-parallel-grow">Git 仓库</strong>
            {dirs.length < Math.min(4, workspaces.length) && (
              <IconAction
                name="plus"
                label="添加关联仓库，跨仓执行同一个需求"
                disabled={busy}
                onClick={() => setDirs([...dirs, ''])}
              />
            )}
          </div>
          {!workspaces.length && <p>请先在 DSH 中添加本地 Git 仓库。</p>}
          {dirs.map((dir, i) => (
            <div key={i} className="sat-parallel-row">
              <div className="sat-parallel-grow">
                <Choice
                  value={dir}
                  disabled={busy}
                  label={'仓库 ' + (i + 1)}
                  placeholder="选择工作区根目录"
                  items={workspaces
                    .filter((w) => w.id === dir || !dirs.includes(w.id))
                    .map((w) => ({
                      id: w.id,
                      label: w.title === w.path ? w.path : w.title + ' · ' + w.path,
                    }))}
                  onChange={(id) => setDirs(dirs.with(i, id))}
                />
              </div>
              {dirs.length > 1 && (
                <IconAction
                  name="close"
                  label={'取消关联仓库 ' + (i + 1)}
                  disabled={busy}
                  onClick={() => setDirs(dirs.filter((_, n) => n !== i))}
                />
              )}
            </div>
          ))}
        </section>
        <section>
          <div className="sat-parallel-row">
            <strong className="sat-parallel-grow">内核与模型</strong>
            {targets.length < 4 && (
              <IconAction
                name="plus"
                label="再加一个独立方案，最多四个"
                disabled={busy}
                onClick={() => setTargets([...targets, ''])}
              />
            )}
          </div>
          {(failed || (models && !choices.length)) && (
            <div className="sat-parallel-row">
              暂无模型，请检查设置
              <IconAction name="refresh" label="重新读取可用模型" onClick={() => refresh(reload + 1)} />
            </div>
          )}
          {targets.map((target, i) => (
            <div key={i} className="sat-parallel-row">
              <small>{i + 1}</small>
              <div className="sat-parallel-grow">
                <Choice
                  grouped
                  value={target}
                  label={'方案 ' + (i + 1) + ' 的内核与模型'}
                  disabled={busy}
                  placeholder={models || failed ? '选择内核与模型' : '读取模型中…'}
                  items={choices}
                  onChange={(id) => setTargets(targets.with(i, id))}
                />
              </div>
              {targets.length > 2 && (
                <IconAction
                  name="close"
                  label={'移除方案 ' + (i + 1)}
                  disabled={busy}
                  onClick={() => setTargets(targets.filter((_, n) => n !== i))}
                />
              )}
            </div>
          ))}
        </section>
      </div>
      <div className="sat-parallel-row">
        <p className="sat-parallel-grow">
          从各仓库最新提交创建工作树。每个方案使用独立会话，按所选模型分别计费。请先提交本地改动或使用 Git
          stash。
        </p>
        <Action
          type="submit"
          title="为每个方案创建工作树和原生会话，立即发送共同需求"
          className="main"
          disabled={!valid || busy}
        >
          <Glyph name={busy ? 'running' : 'play'} />
          启动 {targets.length} 个方案
        </Action>
      </div>
    </form>
  )
}

type Review = NonNullable<ParallelResult['review']>
function Comparison({
  run,
  busy,
  request,
  open,
  ask,
}: {
  run: ParallelRun
  busy: boolean
  request: Request
  open: Props['open']
  ask: (d: Decision) => void
}) {
  const [repoId, selectRepo] = useState(run.repos[0]!.workspace)
  const [reviews, show] = useState<Review[]>([])
  const [counts, summarize] = useState<ParallelResult['summary']>()
  const repo = run.repos.find((r) => r.workspace === repoId)!
  const checkpoint = repo.checkpoint
  const discarded = run.candidates.every((c) => c.status === 'removed')
  function commit(q: ParallelRequest) {
    void request(q).then((result) => {
      if (result) {
        show([])
        summarize(undefined)
      }
    })
  }
  async function review(c: Candidate) {
    const result = await request({ action: 'review', run: run.id, candidate: c.id, workspace: repoId })
    if (result?.review) show((old) => [...old.filter((r) => r.candidate !== c.id), result.review!].slice(-2))
  }
  async function remove(c: Candidate) {
    const key = { run: run.id, candidate: c.id }
    const result = await request({ action: 'prepareRemoval', ...key })
    if (!result?.removal) return
    const { files, version } = result.removal
    ask({
      title: '清理 ' + name(c) + ' 的工作树？',
      description:
        '将归档独立会话，删除该方案在所有仓库的工作树和 ' +
        files.length +
        ' 处文件改动。未采纳的内容无法恢复。原仓库和已采纳的文件不受影响。',
      files,
      confirm: '清理工作树',
      perform: () => commit({ ...key, action: 'remove', version }),
    })
  }
  return (
    <>
      <details>
        <Disclosure title="共同需求与起始提交">共同需求 · {run.repos.length} 个仓库</Disclosure>
        <p className="sat-parallel-note">{run.prompt}</p>
        {run.repos.map((r) => (
          <p key={r.workspace}>
            <code>{r.base.slice(0, 10)}</code> · {r.path}
          </p>
        ))}
      </details>
      <div className="sat-parallel-row sat-parallel-fold">
        <strong>对比仓库</strong>
        {run.repos.map((r) => (
          <Action
            key={r.workspace}
            type="button"
            title={'对比 ' + r.path}
            aria-pressed={repo === r}
            disabled={busy}
            onClick={() => {
              selectRepo(r.workspace)
              show([])
            }}
          >
            <Glyph name="folder" />
            {repoName(r)}
          </Action>
        ))}
        {!discarded && run.candidates.some((c) => !active(c) && c.status !== 'removed') && (
          <Action
            type="button"
            title="统计已结束方案在各仓库的改动文件数"
            disabled={busy}
            onClick={() =>
              void request({ action: 'summary', run: run.id }).then((r) => summarize(r?.summary))
            }
          >
            <Glyph name="outline" />
            {counts ? '刷新汇总' : '变更汇总'}
          </Action>
        )}
        {discarded && (
          <Action
            type="button"
            title="删除本组并行记录及所有撤回检查点"
            className="danger"
            disabled={busy}
            onClick={() =>
              ask({
                title: '删除这组记录？',
                description: '删除后无法找回方案和撤回检查点。原仓库文件不会改变。',
                confirm: '删除记录',
                perform: () => commit({ action: 'forget', run: run.id }),
              })
            }
          >
            删除记录
          </Action>
        )}
      </div>
      {!!counts?.length && (
        <div className="sat-parallel-summary">
          <table>
            <caption>各仓库的改动文件数</caption>
            <thead>
              <tr>
                <th scope="col">方案</th>
                {run.repos.map((r) => (
                  <th scope="col" key={r.workspace}>
                    {repoName(r)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {run.candidates.map((c, i) =>
                c.status === 'removed' || active(c) ? null : (
                  <tr key={c.id}>
                    <th scope="row">
                      {i + 1} · {name(c)}
                    </th>
                    {run.repos.map((r) => {
                      const item = counts.find((x) => x.workspace === r.workspace && x.candidate === c.id)
                      return (
                        <td key={r.workspace}>
                          {item?.note ||
                            (item
                              ? item.count + ' 个' + (item.blocked ? ' · ' + item.blocked + ' 个受限' : '')
                              : '待刷新')}
                        </td>
                      )
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {checkpoint && (
        <div className="sat-parallel-row sat-parallel-checkpoint">
          <Glyph name="check" solid />
          <span className="sat-parallel-grow">
            {repoName(repo)} 已采纳 {checkpoint.files.length} 个文件
          </span>
          <Action
            type="button"
            title="将这次采纳的文件恢复至并跑前的内容"
            disabled={busy}
            onClick={() =>
              ask({
                title: '撤回 ' + repoName(repo) + ' 的采纳？',
                partial: true,
                description:
                  '将勾选的文件恢复至 ' +
                  repo.base.slice(0, 10) +
                  ' 的版本。若此后改过这些文件，将停止撤回。',
                files: checkpoint.files,
                confirm: '撤回采纳',
                perform: (files) =>
                  commit({
                    files,
                    action: 'undo',
                    run: run.id,
                    workspace: repoId,
                    checkpoint: checkpoint.id,
                  }),
              })
            }
          >
            <Glyph name="history" />
            撤回
          </Action>
        </div>
      )}
      <div>
        {run.candidates.map((c, i) => (
          <div key={c.id} className="sat-parallel-option">
            <div className="sat-parallel-row">
              <small>{i + 1}</small>
              <div className="sat-parallel-grow sat-parallel-row">
                <AgentIcon agent={engine(c.provider)} />
                <strong>{name(c)}</strong>
              </div>
              <span className="sat-parallel-state" data-status={c.status}>
                <Glyph name={glyph[c.status]} solid />
                {status[c.status]}
              </span>
            </div>
            <div className="sat-parallel-row">
              {c.status !== 'removed' && (
                <>
                  {c.sid && (
                    <IconAction
                      name="chat"
                      label={'打开 ' + name(c) + ' 的原生会话'}
                      onClick={() => open(c.sid)}
                    />
                  )}
                  {active(c) ? (
                    <IconAction
                      name="pause"
                      label={'停止方案 ' + (i + 1) + ' 的当前回合'}
                      disabled={busy}
                      onClick={() => void request({ action: 'stop', run: run.id, candidate: c.id })}
                    />
                  ) : (
                    <>
                      <Action
                        type="button"
                        title={'查看 ' + repoName(repo) + ' 相对起始提交的文件差异，最多并排对比两个方案'}
                        aria-pressed={reviews.some((r) => r.candidate === c.id)}
                        disabled={busy}
                        onClick={() => void review(c)}
                      >
                        <Glyph name="horizontal" />
                        对比
                      </Action>
                      <IconAction
                        name="remove"
                        label={'检查并清理方案 ' + (i + 1) + ' 的所有工作树'}
                        disabled={busy}
                        onClick={() => void remove(c)}
                      />
                    </>
                  )}
                </>
              )}
            </div>
            {c.status !== 'removed' && (
              <details>
                <Disclosure title={'方案 ' + (i + 1) + ' 的执行结果和工作树路径'}>
                  执行详情{c.tokens ? ' · ' + c.tokens.toLocaleString() + ' tokens' : ''}
                </Disclosure>
                {c.note && <p className="sat-parallel-note">{c.note}</p>}
                <code>{c.path}</code>
              </details>
            )}
            {c.status === 'failed' && <p className="sat-parallel-error">{c.note}</p>}
          </div>
        ))}
      </div>
      {!!reviews.length && (
        <div className="sat-parallel-split">
          {reviews.map((r) => {
            const i = run.candidates.findIndex((c) => c.id === r.candidate)
            return (
              <Diff
                key={r.candidate + r.version}
                review={r}
                label={i + 1 + ' · ' + name(run.candidates[i]!)}
                busy={busy}
                close={() => show(reviews.filter((x) => x !== r))}
                adopt={(files) =>
                  ask({
                    title: '采纳方案 ' + (i + 1) + ' 的改动？',
                    description:
                      '写入 ' +
                      repo.path +
                      '，保留未提交状态。可继续采纳其他文件。检测到本组之外的改动时将停止。',
                    files,
                    confirm: '采纳选中文件',
                    perform: () =>
                      commit({
                        action: 'adopt',
                        run: run.id,
                        candidate: r.candidate,
                        workspace: repoId,
                        files,
                        version: r.version,
                      }),
                  })
                }
              />
            )
          })}
        </div>
      )}
    </>
  )
}

function Diff({
  review,
  label,
  busy,
  close,
  adopt,
}: {
  review: Review
  label: string
  busy: boolean
  close: () => void
  adopt: (files: string[]) => void
}) {
  const [files, select] = useState<string[]>([])
  const available = review.changes.filter((c) => !c.blocked).map((c) => c.file)
  return (
    <section className="sat-parallel-diff" aria-label={label + ' 文件差异'}>
      <div className="sat-parallel-row">
        <strong className="sat-parallel-grow">{label}</strong>
        <IconAction name="close" label={'收起 ' + label + ' 的对比'} onClick={close} />
      </div>
      {!review.changes.length && <p>与起始提交相同</p>}
      {!!available.length && (
        <div className="sat-parallel-row">
          <label className="sat-check sat-parallel-grow">
            <input
              type="checkbox"
              checked={available.length === files.length}
              onChange={(e) => select(e.currentTarget.checked ? available : [])}
            />
            全选 {available.length}
          </label>
          <Action
            type="button"
            title="确认后将勾选文件应用到原仓库"
            disabled={busy || !files.length}
            onClick={() => adopt(files)}
          >
            采纳 {files.length} 个文件
          </Action>
        </div>
      )}
      {review.changes.map((change, i) => (
        <div key={change.file} className="sat-parallel-file">
          <label className="sat-check">
            <input
              type="checkbox"
              disabled={!!change.blocked}
              checked={files.includes(change.file)}
              onChange={(e) =>
                select(
                  e.currentTarget.checked ? [...files, change.file] : files.filter((f) => f !== change.file),
                )
              }
            />
            <code>{change.file}</code>
          </label>
          {change.blocked ? (
            <p>{change.blocked}</p>
          ) : (
            <details open={i === 0}>
              <Disclosure title={'文件差异 · ' + change.file}>查看差异</Disclosure>
              <pre tabIndex={0} aria-label={change.file + ' 差异'}>
                {change.patch.split('\n', 2501).length > 2500
                  ? change.patch
                  : change.patch.split('\n').map((s, n) => (
                      <span key={n} data-sign={s[0]}>
                        {s + '\n'}
                      </span>
                    ))}
              </pre>
            </details>
          )}
        </div>
      ))}
    </section>
  )
}
