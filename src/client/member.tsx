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

export function SessionName({
  r,
  info,
  cmd,
  open,
  wid,
}: {
  r: Row
  info: string
  cmd: Run
  open: (id: string) => void
  wid: string
}) {
  const [title, set] = useState<string>()
  const [saving, save] = useState(false)
  if (title === undefined)
    return (
      <>
        <Action
          className="link sat-name"
          title={'打开会话 · ' + r.title + ' · ' + info}
          disabled={r.archived}
          onClick={() => open(r.id)}
        >
          <AgentIcon agent={engine(r.provider)} />
          <span>{r.title}</span>
        </Action>
        {!r.archived && (
          <IconAction label={'重命名会话 · ' + r.title} name="edit" onClick={() => set(r.title)} />
        )}
      </>
    )
  return (
    <form
      className="sat-name sat-line"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          set(undefined)
        }
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (!title.trim() || saving) return
        if (title.trim() === r.title) return set(undefined)
        save(true)
        try {
          if (await cmd({ action: 'sessionTitle', workspace: wid, sid: r.id, title: title.trim() }))
            set(undefined)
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
        onFocus={(e) => e.target.select()}
        onChange={(e) => set(e.target.value)}
      />
      <Action className="sat-icon" type="submit" aria-label="保存会话名称" disabled={!title.trim() || saving}>
        <Glyph name="check" />
      </Action>
      <IconAction name="close" label="取消重命名" onClick={() => set(undefined)} />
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
