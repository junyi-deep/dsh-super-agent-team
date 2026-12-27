import { Action } from './action.tsx'
import { Glyph } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'
import { engine } from '../shared/schema.ts'
import { Choice } from './choice.tsx'
import { useEffect, useState, useRef, useSyncExternalStore } from 'react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-settings-controller/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { BridgeRemote, DefaultModel } from '../shared/bridge-remote.ts'
import type { Adapter } from './kernels.ts'
import {
  agentModelLabel,
  diagnostics,
  scanHealth,
  agentRows,
  modelDetail,
  providerOption,
  routeFor,
  type Health,
} from './kernels.ts'

export type SettingsProps = {
  remote: BridgeRemote
  adapter: () => Adapter | undefined
  subscribe: (listener: () => void) => () => void
  catalog: () => Promise<RemoteResult<ModelCatalog>>
}

export function Settings({ remote, adapter, subscribe, catalog }: SettingsProps) {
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
  const [expanded, expand] = useState<string>()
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
    <section className="sat-settings">
      <h3>新会话</h3>
      <div className="sat-defaults">
        <label>
          默认内核
          <Choice
            label="新会话默认内核"
            disabled={busy || !data?.groups.length}
            value={draft?.provider ?? ''}
            placeholder={draft?.provider ? draft.provider + '（不可用）' : '请选择'}
            onChange={(id) => data && setDraft(routeFor(data.groups, id, data.default))}
            items={
              data?.groups.map((p) => ({ ...providerOption(p, data.groups), caption: p.name || p.id })) ?? []
            }
          />
        </label>
        <label>
          默认模型
          <Choice
            label="默认模型"
            disabled={busy || !group}
            value={draft?.model ?? ''}
            placeholder={
              draft?.model
                ? (group?.models.length && agentModelLabel(group.id, draft.model)) ||
                  draft.model + '（不可用）'
                : '无可选模型'
            }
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
        <Action
          title="将选中的内核和模型设为 DSH 新会话默认值"
          className="main"
          aria-busy={activity === 'saving'}
          disabled={busy || !dirty || !valid}
          onClick={() => void save()}
        >
          <Glyph name={activity === 'saving' ? 'running' : 'check'} />
          {activity === 'saving' ? '保存中…' : '保存'}
        </Action>
      </div>
      <p>与 DSH 共用默认模型，已绑定的会话保持原内核。</p>
      <div className="sat-health-heading">
        <h3>Agent 状态与版本</h3>
        <Action
          aria-busy={activity === 'loading' && !target}
          title="重新检测本机命令和 ACP 连接"
          disabled={busy}
          onClick={() => void load(true)}
        >
          <Glyph name={busy && !target ? 'running' : 'refresh'} />
          {activity === 'loading' && !target ? '扫描中…' : '重新扫描'}
        </Action>
      </div>
      <div role="status" className="sat-settings-note">
        {note}
      </div>
      {agentRows(data?.groups ?? [], agents, !!acp, version).map((row) => {
        const info = agents?.find((a) => 'acp-' + a.id === row.id)
        const details = info && diagnostics(info)
        const open = expanded === row.id && !!details?.length
        const label = (
          <>
            <AgentIcon agent={engine(row.id)} />
            {row.name}
          </>
        )
        return (
          <div className="sat-health" key={row.id}>
            {details?.length ? (
              <Action
                className="sat-health-name"
                title={(open ? '收起' : '查看') + row.name + ' 的命令路径与诊断'}
                aria-expanded={open}
                onClick={() => expand(open ? undefined : row.id)}
              >
                {label}
                <Glyph name="down" />
              </Action>
            ) : (
              <strong>{label}</strong>
            )}
            <span
              className="sat-health-state"
              data-ok={
                info?.state === 'ready' || (row.id === 'dsh' && row.status === '有可选模型') || undefined
              }
            >
              {busy && !agents ? '检查中' : row.status}
            </span>
            <span className="sat-version">{row.version}</span>
            {row.action && (
              <Action
                disabled={busy}
                title={row.name + ' · ' + row.action}
                onClick={() => void load(row.id.slice(4))}
              >
                {row.id === 'acp-' + target ? '检查中…' : row.action}
              </Action>
            )}
            {open && (
              <div className="sat-health-detail">
                {details.map((text) => (
                  <div key={text}>{text}</div>
                ))}
              </div>
            )}
          </div>
        )
      })}
      <p>
        在 DSH 所在电脑安装并登录所需的 CLI。版本来自 ACP 握手，可能显示桥接程序的版本。扫描不会发送消息。
      </p>
    </section>
  )
}
