import { useRef, useState, type ReactNode } from 'react'
import { type Member, type Row } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { type Run } from './forms.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { RemoveMember } from './member.tsx'
import { directory, sessionSuffixes } from './team-flow.ts'

export function SessionDirectory({
  members,
  sessions,
  wid,
  dir,
  session,
  search,
  setSearch,
  cmd,
  onReference,
  onCreate,
}: {
  members: Member[]
  sessions: Row[]
  wid: string
  dir: (id: string) => string
  session: (r: Row, suffix?: string) => ReactNode
  search: string
  setSearch: (v: string) => void
  cmd: Run
  onReference: () => void
  onCreate: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [limit, setLimit] = useState(20)
  const filter = (term: string) => {
    setLimit(20)
    setSearch(term)
  }
  const clear = () => {
    filter('')
    input.current?.focus()
  }
  const found = directory(members, sessions, wid, dir, search)
  const suffixes = sessionSuffixes(sessions)
  const render = (r: Row) => session(r, suffixes.get(r.id))
  const total = found.members.length + found.local.length + found.other.length
  const lookup = new Map(sessions.map((r) => [r.id, r]))
  return (
    <>
      <div className="sat-directory">
        <div className="sat-directory-search">
          <Glyph name="search" />
          <input
            ref={input}
            aria-label="搜索成员与历史会话"
            placeholder="搜索名称、内核或工作区"
            value={search}
            onChange={(e) => filter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing && search) {
                e.stopPropagation()
                clear()
              }
            }}
          />
          {search && <IconAction name="close" label="清除搜索" onClick={clear} />}
        </div>
        <IconAction name="handoff" label="引用会话" onClick={onReference} />
        <IconAction name="plus" label="新建成员" onClick={onCreate} />
      </div>
      {search.trim() && !total && (
        <div className="sat-empty" role="status">
          <p>没有匹配的成员或可引用的 DSH 会话</p>
          <Action onClick={clear}>清除搜索</Action>
        </div>
      )}
      {(!!found.members.length || !search.trim()) && (
        <>
          <h3>团队成员 · {found.members.length}</h3>
          {found.members.map((m) => {
            const r = lookup.get(m.sid)
            return r ? (
              render(r)
            ) : (
              <div className="sat-item" key={m.sid}>
                {m.role} · 不可用
                <RemoveMember sid={m.sid} cmd={cmd} />
              </div>
            )
          })}
          {!members.length && <small>搜索已有会话，或新建成员。</small>}
        </>
      )}
      {!!found.local.length && (
        <>
          <h3>当前工作区 · {found.local.length}</h3>
          {found.local.slice(0, limit).map(render)}
        </>
      )}
      {!!found.other.length && (
        <>
          <h3>其他工作区 · {found.other.length} · 默认只读</h3>
          {found.other.slice(0, limit).map((r) => (
            <div key={r.id}>
              <small className="sat-directory-source">{dir(r.wid)}</small>
              {render(r)}
            </div>
          ))}
        </>
      )}
      {Math.max(found.other.length, found.local.length) > limit && (
        <Action className="link" onClick={() => setLimit(limit + 20)}>
          查看更多会话
        </Action>
      )}
    </>
  )
}
