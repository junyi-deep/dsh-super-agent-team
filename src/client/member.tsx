import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { useState, useEffect } from 'react'
import { type Member, type Row, levels, engine } from '../shared/schema.ts'
import { roleNames, type Run } from './forms.tsx'
import { Choice } from './choice.tsx'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { AgentIcon } from './icons.tsx'

export function RemoveMember({ sid, cmd }: { sid: string; cmd: Run }) {
  const [armed, arm] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => arm(false), 5000)
    return () => clearTimeout(timer)
  }, [armed])
  const label = armed ? '再次点击，确认移除团队引用，保留原生会话' : '移除成员'
  return (
    <Action
      className="sat-icon danger"
      title={label}
      aria-label={label}
      onBlur={() => arm(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && armed) {
          e.stopPropagation()
          arm(false)
        }
      }}
      onClick={() => {
        if (!armed) return arm(true)
        arm(false)
        void cmd({ action: 'remove', sid })
      }}
    >
      <Glyph key={String(armed)} name={armed ? 'check' : 'remove'} solid={armed} />
    </Action>
  )
}

export type RenameSession = (sid: string, title: string) => Promise<void>

// This is DSH's sidebar rename path. The Session applies the accepted title
// and sequence to the live projection, even for a background conversation.
export async function renameSession(sessions: ISessions, sid: string, title: string) {
  const result = await sessions.using(
    sid as SessionReference['sessionId'],
    { source: 'workspaceOperation' },
    (ref) => ref.binding.session.rename(title),
  )
  if (!result.ok) throw new Error(result.error.message)
}

export function SessionName({
  r,
  info,
  rename,
  open,
}: {
  r: Row
  info: string
  rename: RenameSession
  open: (id: string) => void
}) {
  const [editing, edit] = useState(false)
  if (!editing)
    return (
      <>
        <Action
          className="link sat-name"
          title={'打开会话 · ' + r.title + ' · ' + info}
          disabled={r.archived}
          onClick={() => open(r.id)}
        >
          <AgentIcon agent={r.engine ?? engine(r.provider)} />
          <span>{r.title}</span>
        </Action>
        {!r.archived && (
          <IconAction label={'重命名会话 · ' + r.title} name="edit" onClick={() => edit(true)} />
        )}
      </>
    )
  return <SessionTitleEditor r={r} rename={rename} close={() => edit(false)} />
}

export function SessionTitleEditor({
  r,
  rename,
  close,
}: {
  r: Row
  rename: RenameSession
  close: () => void
}) {
  const [title, set] = useState(r.title)
  const [saving, save] = useState(false)
  const [error, warn] = useState('')
  return (
    <form
      className="sat-name sat-line"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && !saving) {
          e.stopPropagation()
          close()
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!title.trim() || saving) return
        if (title.trim() === r.title) return close()
        save(true)
        try {
          await rename(r.id, title.trim())
          close()
        } catch (error) {
          warn(error instanceof Error ? error.message : '未能确认会话名称，请刷新后核对')
        } finally {
          save(false)
        }
      }}
    >
      <input
        autoFocus
        aria-label="会话名称"
        maxLength={160}
        value={title}
        readOnly={saving}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          set(e.target.value)
          warn('')
        }}
      />
      <Action className="sat-icon" type="submit" aria-label="保存会话名称" disabled={!title.trim() || saving}>
        <Glyph name={saving ? 'running' : 'check'} />
      </Action>
      <IconAction name="close" label="取消重命名" disabled={saving} onClick={close} />
      {error && <small role="alert">{error}</small>}
      {r.blank && !error && (
        <small className="sat-blank-title-hint">首次发言前，DSH 侧栏仍显示「新会话」</small>
      )}
    </form>
  )
}
export function MemberFields({ m, cmd }: { m: Member; cmd: Run }) {
  const [role, set] = useState(m.role)
  const [instructions, edit] = useState(m.instructions)
  const [level, grant] = useState(m.level)
  return (
    <form
      className="sat-member-fields"
      onSubmit={(e) => {
        e.preventDefault()
        if (role.trim()) void cmd({ action: 'member', sid: m.sid, role: role.trim(), level, instructions })
      }}
    >
      <input
        aria-label="角色"
        placeholder="角色"
        required
        maxLength={160}
        value={role}
        onChange={(e) => set(e.target.value)}
      />
      <Choice
        label="成员权限"
        items={levels.map((id) => ({ id, label: roleNames[id] }))}
        value={level}
        onChange={(id) => grant(id as Member['level'])}
      />
      <textarea
        aria-label="角色指令"
        placeholder="角色指令"
        rows={2}
        maxLength={5000}
        value={instructions}
        onChange={(e) => edit(e.target.value)}
      />
      <Action
        type="submit"
        className="sat-icon"
        aria-label="保存角色、权限和指令"
        disabled={!role.trim() || (role === m.role && instructions === m.instructions && level === m.level)}
      >
        <Glyph name="check" solid />
      </Action>
    </form>
  )
}
