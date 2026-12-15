import { Disclosure } from './action.tsx'
import { Choice } from './choice.tsx'
import { useEffect, useState, useRef, useSyncExternalStore } from 'react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { TeamRemote, DefaultModel } from '../shared/remote.ts'
import type { Adapter } from './panel.tsx'
import {
  diagnostics,
  scanHealth,
  agentRows,
  modelDetail,
  providerOption,
  routeFor,
  type Health,
} from './kernels.ts'

type Props = {
  remote: TeamRemote
  adapter: () => Adapter | undefined
  subscribe: (listener: () => void) => () => void
  catalog: () => Promise<RemoteResult<ModelCatalog>>
}

export function Settings({ remote, adapter, subscribe, catalog }: Props) {
  const acp = useSyncExternalStore(subscribe, adapter)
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
  async function load(id?: string | true) {
    const token = ++generation.current
    setActivity('loading')
    setTarget(typeof id === 'string' ? id : undefined)
    setNote('')
    try {
      const readCatalog = async () => {
        const models = await catalog().catch(() => undefined)
        if (generation.current !== token || !models?.ok) return false
        setData(models.value)
        if (!dirty) setDraft(models.value.default)
        return true
      }
      const active = () => generation.current === token
      const show = (rows: Health[]) => {
        if (active()) setAgents(rows)
      }
      const scan = async () => {
        const local = await remote.scanAgents({})
        if (!local.ok || !active()) throw new Error('无法扫描本机命令')
        return local.value
      }
      const [initial, host] = await Promise.all([
        acp && scanHealth(acp, scan, id, show, active).catch(() => undefined),
        remote.hostVersion({}).catch(() => undefined),
      ])
      if (!active()) return
      setVersion(host?.ok ? host.value : '—')
      let health = initial
      setAgents(health?.agents)
      // A cold profile writes defaults after services mount. Do not invalidate a
      // running probe, and stop waiting on detach or on an intentionally empty list.
      if (acp && health) {
        for (let i = 0; i < 6 && !health.agents.length; i++) {
          await new Promise((resolve) => setTimeout(resolve, 400))
          if (!active()) return
          health = await scanHealth(acp, scan, id, show, active)
          show(health.agents)
        }
      }
      if (!active()) return
      const catalogOk = (data && typeof id === 'string' && !health?.connected) || (await readCatalog())
      if (!active()) return
      // Model discovery can finish while the settings panel is opening.
      if (acp && health && health.agents.some((a) => a.checking || a.state === 'saved-unverified')) {
        let latest = await scanHealth(acp, scan)
        show(latest.agents)
        // In-flight probes are owned by the host. Refresh their snapshots without
        // blocking the controls or re-launching an agent on subsequent reads.
        if (latest.agents.some((a) => a.checking)) {
          void (async () => {
            for (let i = 0; i < 35 && active(); i++) {
              await new Promise((resolve) => setTimeout(resolve, 1000))
              if (!active()) return
              latest = await scanHealth(acp, scan)
              show(latest.agents)
              if (!latest.agents.some((a) => a.checking)) {
                if (active()) setNote('ACP 检查完成。')
                return
              }
            }
            if (active()) setNote('检查仍未完成，可稍后重新扫描。')
          })().catch(() => {
            if (active()) setNote('无法刷新 ACP 状态，请重新扫描。')
          })
        } else if (health.agents.some((a) => a.checking)) {
          health.note = 'ACP 检查完成。'
        }
      }
      if (!active()) return
      if (!acp) setNote('正在等待 ACP 服务。若持续未连接，请检查独立适配器是否兼容并重启 DSH。')
      else if (!health) setNote('无法读取 Agent 状态，请检查适配器和设置权限。')
      else if (!catalogOk) setNote('无法读取模型目录，请重新扫描。')
      else setNote(health.note ?? '')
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
  }, [acp])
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
        <button disabled={busy} onClick={() => void load(true)}>
          {activity === 'loading' && !target ? '扫描中…' : '重新扫描'}
        </button>
      </div>
      <div role="status">{note}</div>
      {agentRows(data?.groups ?? [], agents, !!acp, version).map((row) => {
        const info = agents?.find((a) => 'acp-' + a.id === row.id)
        const details = info && diagnostics(info)
        return (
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
            {!!details?.length && (
              <details>
                <Disclosure title={row.name + ' 的命令路径和连接诊断'}>连接详情</Disclosure>
                {details.map((text) => (
                  <div key={text}>{text}</div>
                ))}
              </details>
            )}
          </div>
        )
      })}
      <p>
        内置 ACP 桥接。请在运行 DSH 的电脑上安装并登录所需的
        CLI，启动时自动检查，点击「重新扫描」可重试。若仍找不到命令，请检查 PATH 或重启 DSH。
      </p>
      <p>版本来自 ACP 握手，可能是桥接程序版本。检查连接不会恢复或重发聊天消息。</p>
    </section>
  )
}
