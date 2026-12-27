import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Desk } from '../shared/desk.ts'
import { SessionTitleEditor, type RenameSession } from './member.tsx'
import { Action } from './action.tsx'
import { Glyph, IconAction } from './glyph.tsx'
import { BotAvatar } from './bot-avatar.tsx'
import { botGroups, presence, type scopeDesk } from './desk-view.ts'
import type { Sheet } from './desk.tsx'
import type { DeskStorage } from './desk-storage.ts'
import { useDeskScroll } from './desk-scroll.ts'

type View = ReturnType<typeof scopeDesk>
type NavProps = {
  active: boolean
  storage: DeskStorage
  view: View
  current: string
  session: boolean
  sheet?: Sheet
  issues: Desk['issues']
  select: (id: string) => void
  show: (sheet: Sheet) => void
  sessions: () => void
  create: () => void
  rename: RenameSession
}

export function readPreference(key: string) {
  try {
    return localStorage.getItem('sat.desk.' + key)
  } catch {
    return null
  }
}
export function remember(key: string, value: string) {
  try {
    localStorage.setItem('sat.desk.' + key, value)
  } catch {
    /* ephemeral webview */
  }
}

export function BotRail({
  active,
  storage,
  view,
  current,
  session,
  sheet,
  issues,
  select,
  show,
  sessions,
  create,
  rename,
}: NavProps) {
  const ref = useRef<HTMLElement>(null)
  const directory = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [small, resize] = useState(false)
  const [folded, fold] = useState(() => readPreference('folded') === 'true')
  const [drawer, reveal] = useState(false)
  const [editing, edit] = useState('')
  const [query, search] = useState(() => {
    const saved = storage.get<string>(['rail', 'query'])
    return typeof saved === 'string' ? saved : ''
  })
  const [hidden, hide] = useState<Set<string>>(() => {
    const saved = storage.get<string[]>(['rail', 'hidden'])
    return new Set(Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : [])
  })
  useEffect(() => {
    storage.set(['rail', 'query'], query || undefined)
    storage.set(['rail', 'hidden'], [...hidden])
  }, [query, hidden, storage])
  useLayoutEffect(() => {
    const node = ref.current?.parentElement
    if (!node) return
    const measure = () => {
      resize(node.clientWidth < 660)
      if (node.clientWidth >= 660) reveal(false)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const slim = small ? !drawer : folded
  useDeskScroll(directory, storage, slim ? 'rail-icons' : 'rail', active)
  const groups = botGroups(view, slim ? '' : query)
  const review = new Map<string, string[]>()
  for (const item of issues) {
    const rows = review.get(item.tid) || []
    rows.push(item.reason)
    review.set(item.tid, rows)
  }
  const finish = (id: string) => {
    edit('')
    requestAnimationFrame(() => {
      const buttons = ref.current?.querySelectorAll<HTMLButtonElement>('button[data-bot]')
      const row = Array.from(buttons ?? []).find((b) => b.dataset.bot === id)
      const trigger = row?.nextElementSibling
      ;(trigger instanceof HTMLButtonElement ? trigger : (row ?? input.current))?.focus({
        preventScroll: true,
      })
    })
  }
  const activate = (id: string) => {
    edit('')
    select(id)
    reveal(false)
  }
  const admin = sheet?.kind === 'projects'
  const toggle = () => {
    edit('')
    if (small) reveal(!drawer)
    else {
      fold(!folded)
      remember('folded', String(!folded))
    }
  }
  const close = () => {
    edit('')
    reveal(false)
    ref.current?.querySelector<HTMLButtonElement>('.sat-rail-head button')?.focus()
  }
  return (
    <>
      {drawer && <div className="sat-rail-shade" aria-hidden onClick={close} />}
      <nav
        ref={ref}
        className="sat sat-home sat-rail"
        aria-label="主控目录"
        data-folded={slim}
        data-drawer={drawer}
        onBlur={(e) => {
          if (drawer && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) reveal(false)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape' && drawer && !e.defaultPrevented) {
            e.preventDefault()
            close()
          }
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
          const list = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-bot]'))
          const at = list.indexOf(e.target as HTMLButtonElement)
          if (at === -1 && !((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target === input.current))
            return
          e.preventDefault()
          const next =
            e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? at + 1 : at - 1
          list[next < 0 ? list.length - 1 : next % list.length]?.focus()
        }}
      >
        <div className="sat-rail-head">
          {!slim && (
            <>
              <Glyph name="robot" />
              <h2>主控</h2>
              <small>{view.teams.length}</small>
            </>
          )}
          <IconAction
            name="rail"
            label={slim ? '展开主控目录' : '收起主控目录'}
            aria-expanded={!slim}
            onClick={toggle}
          />
        </div>
        {!slim && (
          <div className="sat-home-search">
            <Glyph name="search" />
            <input
              aria-label="搜索主控"
              placeholder="搜索主控"
              ref={input}
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  search('')
                }
                if (e.key === 'Enter' && groups.length === 1 && groups[0]?.teams.length === 1)
                  activate(groups[0].teams[0]!.id)
              }}
            />
            {query && (
              <IconAction
                name="close"
                label="清空主控搜索"
                onClick={() => {
                  search('')
                  input.current?.focus()
                }}
              />
            )}
          </div>
        )}
        <div className="sat-rail-scroll" ref={directory}>
          <Action
            className="sat-rail-all"
            data-bot=""
            aria-pressed={!current && !session && !admin}
            aria-label="全部主控"
            title="查看全部主控的需求"
            onClick={() => activate('')}
          >
            <Glyph name="stack" />
            {!slim && '全部主控'}
          </Action>
          {groups.map(({ wid, name, teams }) => {
            const expanded = slim || !!query.trim() || !hidden.has(wid)
            return (
              <div className="sat-rail-group" key={wid}>
                {!slim &&
                  (!query.trim() ? (
                    <Action
                      className="sat-rail-group-label"
                      aria-expanded={expanded}
                      title={(expanded ? '收起' : '展开') + '工作区 · ' + name}
                      onClick={() => {
                        const n = new Set(hidden)
                        if (expanded) n.add(wid)
                        else n.delete(wid)
                        hide(n)
                      }}
                    >
                      <Glyph name="down" />
                      <span>{name}</span>
                      <small>{teams.length}</small>
                    </Action>
                  ) : (
                    <small className="sat-rail-group-label">{name}</small>
                  ))}
                {expanded &&
                  teams.map((t) => {
                    const bot = view.bots.get(t.id)
                    const pending = review.get(t.id)
                    const status = presence(t, bot, view.byId.get(t.leader)?.running, pending?.[0])
                    const count = pending?.length || 0
                    const unread = view.newResults.get(t.id) ?? 0
                    const note = status.state === 'ready' ? bot?.bio || '@' + bot?.handle : status.label
                    const label = [
                      t.name,
                      '@' + bot?.handle,
                      status.label,
                      count ? count + ' 项待处理' : '',
                      unread ? unread + ' 项新成果' : '',
                      name,
                      bot?.bio,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                    const lead = view.byId.get(t.leader)
                    const editable = !slim && lead?.wid === wid
                    if (editable && editing === t.id)
                      return (
                        <SessionTitleEditor
                          key={t.id + lead.id}
                          r={lead}
                          rename={rename}
                          close={() => finish(t.id)}
                        />
                      )
                    return (
                      <div key={t.id} className="sat-rail-row">
                        <Action
                          className="sat-rail-contact"
                          data-bot={t.id}
                          data-state={status.state}
                          data-unread={unread > 0}
                          aria-pressed={t.id === current && !session && !admin}
                          title={'查看主控 · ' + label}
                          aria-label={label}
                          onClick={() => activate(t.id)}
                        >
                          <span className="sat-rail-face">
                            <BotAvatar id={t.id} avatar={bot?.avatar} size={slim ? 30 : 34} />
                            <i />
                          </span>
                          {!slim && (
                            <span className="sat-rail-name">
                              <strong>{t.name}</strong>
                              <small key={status.state}>
                                {status.state !== 'ready' && (
                                  <Glyph
                                    name={
                                      status.state === 'busy'
                                        ? 'running'
                                        : status.state === 'away'
                                          ? 'pause'
                                          : 'bell'
                                    }
                                  />
                                )}
                                {note}
                              </small>
                              {!!count && (
                                <span className="sat-rail-count" key={count}>
                                  {count > 99 ? '99+' : count}
                                </span>
                              )}
                            </span>
                          )}
                        </Action>
                        {editable && (
                          <IconAction
                            name="edit"
                            label={'重命名主控会话 · ' + t.name}
                            onClick={() => edit(t.id)}
                          />
                        )}
                      </div>
                    )
                  })}
              </div>
            )
          })}
          {!groups.length && !!query && !slim && <p>没有匹配的主控</p>}
        </div>
        <div className="sat-rail-foot">
          <Action
            title="浏览工作区会话、对比并行方案或管理工作流"
            aria-label="工作区会话"
            aria-pressed={session && !sheet}
            onClick={() => {
              reveal(false)
              sessions()
            }}
          >
            <Glyph name="chat" />
            {!slim && '会话'}
          </Action>
          <Action
            title="项目、团队模板、记忆与用量"
            aria-label="项目、团队模板、记忆与用量"
            aria-pressed={sheet?.kind === 'projects'}
            onClick={() => {
              reveal(false)
              show({ kind: 'projects', tid: current || undefined })
            }}
          >
            <Glyph name="folder" />
            {!slim && '项目'}
          </Action>
          <Action
            title="打开 DSH 新会话，选择内核或发起编队"
            aria-label="新会话"
            onClick={() => {
              reveal(false)
              create()
            }}
          >
            <Glyph name="plus" />
            {!slim && '新会话'}
          </Action>
        </div>
      </nav>
    </>
  )
}
