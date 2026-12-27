import { useEffect, useRef, useState } from 'react'
import type { Overview } from '../shared/overview.ts'
import type { TeamRemote } from '../shared/remote.ts'
import { names, type VacancyGroup } from '../shared/schema.ts'
import { eligibleSession, seatKey } from '../shared/seats.ts'
import { Action } from './action.tsx'
import { Choice } from './choice.tsx'
import { Glyph } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'

// Refresh mounted projections after an owner action, even across host portals.
const changes = new EventTarget()
export function seatsChanged() {
  changes.dispatchEvent(new Event('change'))
}
export function onSeatsChanged(fn: () => void) {
  changes.addEventListener('change', fn)
  return () => changes.removeEventListener('change', fn)
}

type Props = Pick<Overview, 'sessions' | 'workspaces'> & {
  team: Pick<Overview['teams'][number], 'id' | 'members' | 'wid' | 'vacancies'>
  remote: TeamRemote
}

export function SeatBar({ team, sessions, workspaces, remote }: Props) {
  const seats = team.vacancies ?? []
  const [pick, toggle] = useState(false)
  const [role, select] = useState('')
  const [sid, choose] = useState('')
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const guard = useRef(false)
  const slot = seats.find((v) => seatKey(v) === role) ?? seats[0]
  const key = slot && seatKey(slot)
  useEffect(() => {
    choose('')
  }, [key, team.id])
  if (!slot) return null
  const display = (v: VacancyGroup) =>
    v.role + ' · ' + names[v.engine] + (v.tasks.length ? ' · ' + v.tasks.length + ' 步' : '')
  const options = sessions
    .filter((r) => !team.members.includes(r.id) && eligibleSession(r, slot))
    .sort((a, b) => Number(b.wid === team.wid) - Number(a.wid === team.wid))
  const selected = options.find((r) => r.id === sid)
  const dir = (wid: string) => {
    const name = workspaces.find((w) => w.id === wid)?.title
    return name === 'default-workspace' ? '默认工作区' : (name ?? wid)
  }
  async function submit(slots: VacancyGroup[], reuse = false) {
    if (guard.current || (reuse && !selected)) return
    guard.current = true
    setBusy(true)
    warn('')
    try {
      const result = await remote.command({
        action: 'fillSeats',
        team: team.id,
        seats: slots,
        ...(reuse && selected && { sid: selected.id, workspace: selected.wid }),
      })
      if (!result.ok) throw result.error
      if (!result.value.ok) warn(result.value.note)
      else {
        choose('')
        toggle(false)
      }
    } catch (e) {
      warn(e instanceof Error ? e.message : '补员失败，请检查连接后重试')
    } finally {
      seatsChanged()
      guard.current = false
      setBusy(false)
    }
  }
  return (
    <section className="sat-seats" aria-label="补齐团队成员" aria-busy={busy}>
      <div className="sat-seat-summary">
        <div className="sat-seat-label" role="status">
          <Glyph name={busy ? 'running' : '成员'} />
          <strong>
            {busy ? '正在补齐' : '待补员'} · {seats.length}
          </strong>
          <span>
            {seats.map((s) => s.role).join('、')} ·{' '}
            {[...new Set(seats.map((s) => names[s.engine]))].join(' / ')}
          </span>
        </div>
        <div className="sat-seat-actions">
          <Action
            className="main"
            title={'按指定内核补齐全部缺员 · ' + seats.map(display).join('、')}
            disabled={busy}
            onClick={() => void submit(seats)}
          >
            <Glyph name={busy ? 'running' : 'plus'} />
            一键补齐
          </Action>
          <Action
            title={pick ? '收起会话选择' : '为指定角色选择已有会话'}
            disabled={busy}
            aria-expanded={pick}
            onClick={() => {
              toggle(!pick)
              warn('')
            }}
          >
            <Glyph name="成员" />
            已有会话
            <Glyph name="down" />
          </Action>
        </div>
      </div>
      {pick && (
        <div className="sat-seat-picker">
          {seats.length > 1 ? (
            <Choice
              label="选择待补角色"
              value={seatKey(slot)}
              disabled={busy}
              items={seats.map((s) => ({ id: seatKey(s), label: display(s), provider: s.engine }))}
              onChange={(k) => {
                select(k)
                choose('')
              }}
            />
          ) : (
            <span>
              <AgentIcon agent={slot.engine} />
              {display(slot)}
            </span>
          )}
          {options.length ? (
            <>
              <Choice
                label="选择已有会话"
                placeholder="选择已有会话"
                value={sid}
                disabled={busy}
                items={options.map((r) => ({
                  id: r.id,
                  label: r.title + ' · ' + dir(r.wid) + ' · ' + r.id.slice(-6),
                  provider: r.provider,
                  engine: r.engine,
                }))}
                onChange={(id) => {
                  choose(id)
                  warn('')
                }}
              />
              <Action
                className="main"
                disabled={!selected || busy}
                title={
                  '将所选会话作为「' + slot.role + '」加入团队' + (slot.tasks.length ? '并分配对应步骤' : '')
                }
                onClick={() => void submit([slot], true)}
              >
                绑定
              </Action>
            </>
          ) : (
            <small>暂无可用的 {names[slot.engine]} 空闲会话</small>
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
    </section>
  )
}
