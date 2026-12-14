import { Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useState } from 'react'
import { Glyph } from './glyph.tsx'

type Option = { id: string; label: string; disabled?: boolean }
interface Props {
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
  const [query, search] = useState('')
  const id = value ?? local ?? (placeholder ? '' : items[0]?.id)
  const selected = items.find((x) => x.id === id)
  const caption =
    selected?.label ?? (items.length ? (placeholder ?? '请重新选择') : (placeholder ?? '暂无可选项'))
  const close = () => {
    setOpen(false)
    search('')
  }
  const term = query.trim().toLowerCase()
  const searchable = items.length >= 6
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
        items={searchable && term ? items.filter((x) => x.label.toLowerCase().includes(term)) : items}
        selectedId={selected?.id}
        onClose={close}
        onSelect={(next) => {
          close()
          if (next === selected?.id) return
          setLocal(next)
          onChange?.(next)
        }}
        anchor={
          <button
            type="button"
            className="sat-trigger"
            aria-label={label + '，' + caption}
            aria-haspopup="menu"
            aria-expanded={open && !disabled && !!items.length}
            title={title || caption}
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
            <span>{caption}</span>
            <Glyph name="down" />
          </button>
        }
      />
    </>
  )
}
