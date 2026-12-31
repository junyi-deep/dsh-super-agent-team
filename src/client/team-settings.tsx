import { useEffect, useState } from 'react'
import type { Snapshot } from '../shared/schema.ts'
import type { TeamRemote } from '../shared/remote.ts'
import type { BridgeNavigation } from './client-state.ts'
import type { OpenTeam } from './desk.tsx'
import { Action, Disclosure } from './action.tsx'
import { LimitsForm, MemberProviderChoice, TeamModeChoice, modeNames, type Run } from './forms.tsx'
import { Glyph, IconAction } from './glyph.tsx'

type Props = {
  remote: TeamRemote
  open: OpenTeam
  bridge?: BridgeNavigation
}

export function TeamSettings({ remote, open, bridge }: Props) {
  const [snapshot, update] = useState<Snapshot>()
  const [request, refresh] = useState(0)
  const [busy, pending] = useState(true)
  const [error, fail] = useState('')
  const [notice, inform] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    pending(true)
    fail('')
    remote
      .snapshot({}, controller.signal)
      .then((reply) => {
        if (controller.signal.aborted) return
        if (!reply.ok) throw Error()
        update(reply.value)
      })
      .catch(() => {
        if (!controller.signal.aborted) fail('无法读取团队设置，请刷新后重试。')
      })
      .finally(() => {
        if (!controller.signal.aborted) pending(false)
      })
    return () => controller.abort()
  }, [remote, request])
  const save: Run = async (command) => {
    if (busy || !snapshot) return
    pending(true)
    inform('')
    fail('')
    try {
      const reply = await remote.command({ ...command, revision: snapshot.data.revision })
      if (!reply.ok) throw Error()
      if (reply.value.ok) {
        inform(command.team ? '已保存团队设置' : '已保存全局限制')
        refresh((v) => v + 1)
      } else {
        fail(reply.value.note)
      }
      return reply.value
    } catch {
      fail('未能确认保存结果，请刷新后核对。')
    } finally {
      pending(false)
    }
  }
  const sessions = new Map(snapshot?.sessions.filter((r) => !r.archived && !r.child).map((r) => [r.id, r]))
  return (
    <div className="sat sat-home">
      <section className="sat-settings sat-team-settings" aria-label="团队设置">
        <div className="sat-home-section">
          <h2>全局限制</h2>
          <IconAction
            name={busy ? 'running' : 'refresh'}
            label="重新读取团队设置"
            disabled={busy}
            onClick={() => {
              inform('')
              refresh((v) => v + 1)
            }}
          />
        </div>
        {error && (
          <div role="alert" className="sat-home-error">
            {error}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {!snapshot && busy && <p role="status">正在读取设置…</p>}
        {snapshot && (
          <>
            <fieldset disabled={busy}>
              <LimitsForm limits={snapshot.data.limits} run={save} key={snapshot.data.revision} />
            </fieldset>
            <p>全局限制与各团队的限制取较小值。累计 Token 为 0 时不限总量。</p>
            <div className="sat-home-section">
              <h2>各团队设置</h2>
            </div>
            {!snapshot.data.teams.length && <p>创建团队后，可在此调整成员默认内核、权限和执行方式。</p>}
            {snapshot.data.teams.map((t) => {
              const target = [t.leader, ...t.members.map((m) => m.sid)].find(
                (id) => sessions.get(id)?.wid === t.wid,
              )
              // DSH hides conversation views before the first turn. Use the
              // same controls here without creating a turn or changing sessions.
              if (target && sessions.get(target)?.blank) {
                return (
                  <details key={t.id} className="sat-fold">
                    <Disclosure title={'团队设置 · ' + t.name}>
                      <span className="sat-home-copy">
                        <strong>{t.name}</strong>
                        <small>
                          {[sessions.get(target)?.title, modeNames[t.mode], t.members.length + ' 人'].join(
                            ' · ',
                          )}
                        </small>
                      </span>
                    </Disclosure>
                    <div className="sat-grid">
                      <TeamModeChoice t={t} busy={busy} run={save} />
                      <MemberProviderChoice t={t} busy={busy} run={save} providers={snapshot.providers} />
                    </div>
                    <details className="sat-fold">
                      <Disclosure title="团队限制">团队限制</Disclosure>
                      <fieldset disabled={busy}>
                        <LimitsForm limits={t.limits} team={t.id} run={save} />
                      </fieldset>
                    </details>
                  </details>
                )
              }
              return (
                <div key={t.id} className="sat-home-row">
                  <Action
                    className="sat-row-content"
                    disabled={!target}
                    title={'打开编排设置 · ' + t.name}
                    onClick={() => target && open(target, t.id, false, { page: 'settings' })}
                  >
                    <Glyph name="成员" />
                    <span className="sat-home-copy">
                      <strong>{t.name}</strong>
                      <small>
                        {target
                          ? [sessions.get(target)?.title, modeNames[t.mode], t.members.length + ' 人'].join(
                              ' · ',
                            )
                          : '工作区会话不可用'}
                      </small>
                    </span>
                    <Glyph name="jump" />
                  </Action>
                </div>
              )
            })}
          </>
        )}
        {bridge && (
          <>
            <div className="sat-home-section">
              <h2>Agent 内核</h2>
            </div>
            <Action title="在 Agent 内核中设置新会话默认值、检查连接" onClick={() => bridge.open('settings')}>
              <Glyph name="设置" />
              内核设置
            </Action>
          </>
        )}
      </section>
    </div>
  )
}
