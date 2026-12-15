import { Choice } from './choice.tsx'
import { useEffect, useState, useRef } from 'react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { TeamRemote, DefaultModel } from '../shared/remote.ts'
import type { Adapter } from './panel.tsx'
import { scanHealth, agentRows, modelDetail, providerOption, routeFor, type Health } from './kernels.ts'

type Props = {
  remote: TeamRemote
  adapter: () => Adapter | undefined
  catalog: () => Promise<RemoteResult<ModelCatalog>>
}

export function Settings({ remote, adapter, catalog }: Props) {
  const [data, setData] = useState<ModelCatalog>()
  const [agents, setAgents] = useState<Health[]>()
  const [version, setVersion] = useState('—')
  const [draft, setDraft] = useState<DefaultModel>()
  const [activity, setActivity] = useState<'loading' | 'saving' | null>('loading')
  const busy = activity !== null
  const [note, setNote] = useState('')
  const generation = useRef(0)
  const dirty = draft?.provider !== data?.default.provider || draft?.model !== data?.default.model
  const [target, setTarget] = useState<string>()
  async function load(id?: string) {
    const token = ++generation.current
    setActivity('loading')
    setTarget(id)
    setNote('')
    const acp = adapter()
    try {
      // The host catalog may discover providers. A rescan by itself must
      // only inspect PATH and the adapter cache, never enumerate all models.
      const readCatalog = async () => {
        const models = await catalog().catch(() => undefined)
        if (generation.current !== token || !models?.ok) return false
        setData(models.value)
        if (!dirty) setDraft(models.value.default)
        return true
      }
      let catalogOk = !!data || (await readCatalog())
      if (generation.current !== token) return
      const [health, host] = await Promise.all([
        acp &&
          scanHealth(
            acp,
            async () => {
              const local = await remote.scanAgents({})
              if (!local.ok || generation.current !== token) throw new Error('无法扫描本机命令')
              return local.value
            },
            id,
          ).catch(() => undefined),
        remote.hostVersion({}).catch(() => undefined),
      ])
      if (generation.current !== token) return
      setVersion(host?.ok ? host.value : '—')
      setAgents(health?.agents)
      if (health?.connected) catalogOk = await readCatalog()
      if (generation.current !== token) return
      if (acp && !health) setNote('无法读取 Agent 状态，请检查适配器和设置权限。')
      else if (!catalogOk) setNote('无法读取模型目录，请重新扫描。')
      else setNote(health?.note ?? (data && acp ? '扫描完成。可按需检查单个 Agent 的连接。' : ''))
    } catch {
      if (generation.current === token) setNote('无法连接宿主，请重新扫描。')
    } finally {
      if (generation.current === token) {
        setActivity(null)
        setTarget(undefined)
      }
    }
  }
  useEffect(() => {
    void load()
    return () => {
      generation.current++
    }
  }, [])
  async function save() {
    if (!data || !draft) return
    setActivity('saving')
    setNote('')
    try {
      const { provider, model } = draft
      const reply = await remote.setDefault({ provider, model })
      setNote(reply.ok ? reply.value.note : reply.error.message)
      if (reply.ok && reply.value.ok) setData({ ...data, default: draft })
    } catch {
      setNote('保存失败，请检查连接并重试')
    } finally {
      setActivity(null)
    }
  }
  const group = data?.groups.find((g) => g.id === draft?.provider)
  const valid = group?.models.some((m) => m.id === draft?.model)
  return (
    <section className="sat sat-settings">
      <h2>Super Agent Team</h2>
      <h3>基本设置</h3>
      <div className="sat-defaults">
        <label>
          新会话默认内核
          <Choice
            label="新会话默认内核"
            disabled={busy || !data?.groups.length}
            value={draft?.provider ?? ''}
            placeholder={draft?.provider ? draft.provider + '（不可用）' : '请选择'}
            onChange={(id) => data && setDraft(routeFor(data.groups, id, data.default))}
            items={data?.groups.map((p) => providerOption(p, data.groups)) ?? []}
          />
        </label>
        <label>
          默认模型
          <Choice
            label="默认模型"
            disabled={busy || !group}
            value={draft?.model ?? ''}
            placeholder={draft?.model ? draft.model + '（不可用）' : '无可选模型'}
            onChange={(id) => group && setDraft({ provider: group.id, model: id })}
            items={
              group?.models.map((m) => ({
                id: m.id,
                label: m.name,
                provider: group.id,
                detail: modelDetail(m),
              })) ?? []
            }
          />
        </label>
        <button className="main" disabled={busy || !dirty || !valid} onClick={() => void save()}>
          {activity === 'saving' ? '保存中…' : '保存'}
        </button>
      </div>
      <p>写入 DSH 当前配置。原生模型菜单也会更新默认值，已绑定的会话保持原内核。</p>
      <div className="sat-health-heading">
        <h3>Agent 状态与版本</h3>
        <button disabled={busy} onClick={() => void load()}>
          {activity === 'loading' && !target ? '扫描中…' : '重新扫描'}
        </button>
      </div>
      <div role="status">{note}</div>
      {agentRows(data?.groups ?? [], agents, !!adapter(), version).map((row) => (
        <div className="sat-health" key={row.id}>
          <strong>{row.name}</strong>
          <span>{row.status}</span>
          <span className="sat-version">{row.version}</span>
          {row.action && (
            <button
              disabled={busy}
              aria-label={row.name + ' ' + row.action}
              onClick={() => void load(row.id.slice(4))}
            >
              {row.id === 'acp-' + target ? '检查中…' : row.action}
            </button>
          )}
        </div>
      ))}
      <p>
        内置 ACP 桥接。请在运行 DSH 的电脑上安装并登录所需的 CLI，再点「重新扫描」。若仍找不到命令，请检查
        PATH 或重启 DSH。
      </p>
      <p>版本来自 ACP 握手，可能是桥接程序版本。检查连接不会恢复或重发聊天消息。</p>
    </section>
  )
}
