import { ui } from './client-state.ts'
import { groupedModels } from './kernels.ts'
import { Action } from './action.tsx'
import { BotAvatar } from './bot-avatar.tsx'
import { AgentIcon } from './icons.tsx'
import { engine, type Engine } from '../shared/schema.ts'
import { createPortal } from 'react-dom'
import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useState, useLayoutEffect, useEffect, useRef } from 'react'
import { Glyph } from './glyph.tsx'

type Option = {
  id: string
  label: string
  disabled?: boolean
  botAvatar?: string
  provider?: string
  engine?: Engine
  caption?: string
  detail?: string
  group?: { id: string; label: string }
}
interface Props {
  grouped?: boolean
  icon?: '成员' | '任务'
  items: Option[]
  label: string
  value?: string
  defaultValue?: string
  name?: string
  disabled?: boolean
  required?: boolean
  title?: string
  placeholder?: string
  onChange?: (id: string) => void
}

// Keep the displayed choice and submitted value together. Never redirect work
// to the first remaining session when the selected participant disappears.
export function Choice({
  grouped,
  icon,
  items,
  label,
  value,
  defaultValue,
  name,
  disabled,
  required,
  title,
  placeholder,
  onChange,
}: Props) {
  const [local, setLocal] = useState(defaultValue ?? (placeholder ? undefined : items[0]?.id))
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [toggled, setToggled] = useState(new Set<string>())
  const search = (value: string) => {
    setQuery(value)
    setToggled(new Set())
  }
  const id = value ?? local ?? (placeholder ? '' : items[0]?.id)
  const selected = items.find((x) => x.id === id)
  const caption =
    selected?.label ?? (items.length ? (placeholder ?? '请重新选择') : (placeholder ?? '暂无可选项'))
  const close = () => {
    setOpen(false)
    search('')
  }
  const term = query.trim().toLowerCase()
  const searchable = grouped || items.length >= 6
  const shown = searchable && term ? items.filter((x) => x.label.toLowerCase().includes(term)) : items
  const render = (x: Option) =>
    x.botAvatar !== undefined ? (
      <>
        <BotAvatar id={x.id} avatar={x.botAvatar} size={19} />
        <span>{x.label}</span>
      </>
    ) : x.provider ? (
      <>
        <AgentIcon agent={x.engine ?? engine(x.provider)} />
        {(x.caption ?? x.label) && <span>{x.caption ?? x.label}</span>}
      </>
    ) : (
      <span>{x.label}</span>
    )
  const option = (x: Option) =>
    x.provider || x.botAvatar !== undefined
      ? {
          ...x,
          label: (
            <MenuCaption label={x.label} hint={label + ' · ' + x.label}>
              {grouped ? <span className="sat-model-name">{x.caption ?? x.label}</span> : render(x)}
              {x.detail && <small>{x.detail}</small>}
            </MenuCaption>
          ),
        }
      : x
  const groups = grouped ? groupedModels(items, id, term, toggled) : []
  const menuItems = grouped
    ? groups.flatMap((group) => {
        const { id, provider, expanded, current, count } = group
        if (term) return [{ type: 'label' as const, id, text: group.label }, ...group.children.map(option)]
        const summary = [group.label, current, count + ' 个模型'].filter(Boolean).join(' · ')
        const hint = (expanded ? '收起' : '展开') + ' · ' + summary
        return [
          {
            id,
            label: (
              <MenuCaption label={hint} hint={hint} expanded={expanded}>
                <AgentIcon agent={engine(provider)} />
                <span className="sat-group-name">{group.label}</span>
                <span className="sat-group-value">{current}</span>
                <span className="sat-group-count">{count}</span>
                <Glyph name="down" />
              </MenuCaption>
            ),
          },
          ...(expanded ? group.children.map(option) : []),
        ]
      })
    : shown.map(option)
  return (
    <>
      {name && <input type="hidden" name={name} disabled={disabled} value={selected?.id ?? ''} />}
      <Menu
        className="sat-choice"
        open={open && !disabled && !!items.length}
        portal
        autoFocus
        minWidthFromAnchor
        maxVisibleRows={8}
        search={
          searchable
            ? {
                label: '搜索' + label.replace(/^选择/, ''),
                value: query,
                onChange: search,
                clearLabel: '清除搜索',
                emptyMessage: '没有匹配项',
                skipAutoFocusOnTouch: true,
              }
            : undefined
        }
        items={menuItems}
        selectedId={selected?.id}
        onClose={close}
        onSelect={(next) => {
          if (groups.some((g) => g.id === next)) {
            setToggled((prev) => {
              const updated = new Set(prev)
              if (updated.has(next)) updated.delete(next)
              else updated.add(next)
              return updated
            })
            return
          }
          close()
          if (next === selected?.id) return
          setLocal(next)
          onChange?.(next)
        }}
        anchor={
          <Action
            type="button"
            className="sat-trigger"
            aria-label={label + '，' + caption}
            aria-haspopup="menu"
            aria-expanded={open && !disabled && !!items.length}
            title={title || label + ' · ' + caption}
            disabled={disabled || !items.length}
            data-missing={required && !disabled && !selected ? '' : undefined}
            onClick={() => (open ? close() : setOpen(true))}
            onKeyDown={(e) => {
              if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                setOpen(true)
              }
            }}
          >
            {icon && <Glyph name={icon} />}
            {selected ? render(selected) : <span>{caption}</span>}
            <Glyph name="down" />
          </Action>
        }
      />
    </>
  )
}

// DSH owns the actual menuitem button. Anchor its hint to the full row,
// not to the small logo nested inside the item label.
let dismissMenuHint: (() => void) | undefined
function MenuCaption({
  hint,
  label,
  children,
  expanded,
}: {
  hint: string
  label: string
  children: React.ReactNode
  expanded?: boolean
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [bounds, set] = useState<DOMRect>()
  useLayoutEffect(() => {
    if (expanded === undefined) return
    const row = ref.current?.closest('button')
    row?.setAttribute('aria-expanded', String(expanded))
    return () => row?.removeAttribute('aria-expanded')
  }, [expanded])
  useLayoutEffect(() => {
    const row = ref.current?.closest('button')
    if (!row) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const hide = () => {
      if (dismissMenuHint === hide) dismissMenuHint = undefined
      clearTimeout(timer)
      set(undefined)
    }
    const show = () => {
      dismissMenuHint?.()
      dismissMenuHint = hide
      clearTimeout(timer)
      set(row.getBoundingClientRect())
    }
    const focus = () => {
      if (row.matches(':focus-visible')) show()
    }
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') {
        dismissMenuHint?.()
        dismissMenuHint = hide
        timer = setTimeout(show, 100)
      }
    }
    row.addEventListener('pointerenter', enter)
    row.addEventListener('pointerleave', hide)
    row.addEventListener('focus', focus)
    row.addEventListener('blur', hide)
    row.addEventListener('pointerdown', hide)
    focus()
    return () => {
      if (dismissMenuHint === hide) dismissMenuHint = undefined
      clearTimeout(timer)
      row.removeEventListener('pointerenter', enter)
      row.removeEventListener('pointerleave', hide)
      row.removeEventListener('focus', focus)
      row.removeEventListener('blur', hide)
      row.removeEventListener('pointerdown', hide)
    }
  }, [])
  useEffect(() => {
    if (!bounds) return
    const hide = () => set(undefined)
    const transfer = (event: FocusEvent) => {
      if (event.target !== ref.current?.closest('button')) hide()
    }
    document.addEventListener('focusin', transfer)
    window.addEventListener('resize', hide)
    document.addEventListener('scroll', hide, true)
    return () => {
      document.removeEventListener('focusin', transfer)
      window.removeEventListener('resize', hide)
      document.removeEventListener('scroll', hide, true)
    }
  }, [bounds])
  return (
    <span ref={ref} className={ui + '-agent-choice'} data-expanded={expanded} aria-label={label}>
      {children}
      {bounds &&
        createPortal(
          <span
            role="tooltip"
            className={ui + '-choice-hint'}
            style={{
              left: Math.max(8, Math.min(bounds.left, innerWidth - 308)),
              ...(bounds.top > innerHeight / 2
                ? { bottom: innerHeight - bounds.top + 4 }
                : { top: bounds.bottom + 4 }),
            }}
          >
            {hint}
          </span>,
          document.body,
        )}
    </span>
  )
}
