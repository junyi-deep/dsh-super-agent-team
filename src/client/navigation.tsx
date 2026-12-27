import { useRef, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ui } from './client-state.ts'

// Sidebar owns the actual button and its click / keyboard behavior. Its compact
// rail already has a tooltip; on the wide rail anchor one to the same button.
export function SidebarTip({ size, label, children }: { size: number; label: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [anchor, setAnchor] = useState<DOMRect>()
  useEffect(() => {
    const button = ref.current?.closest('button')
    if (!button || size !== 16) return
    const on = () => setAnchor(button.getBoundingClientRect()),
      off = () => setAnchor(undefined)
    const focus = () => {
      if (button.matches(':focus-visible')) on()
    }
    const hover = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') on()
    }
    button.addEventListener('click', off)
    window.addEventListener('resize', off)
    document.addEventListener('scroll', off, true)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') off()
    }
    button.addEventListener('focus', focus)
    button.addEventListener('blur', off)
    button.addEventListener('pointerenter', hover)
    button.addEventListener('pointerleave', off)
    button.addEventListener('keydown', key)
    return () => {
      button.removeEventListener('click', off)
      window.removeEventListener('resize', off)
      document.removeEventListener('scroll', off, true)
      button.removeEventListener('focus', focus)
      button.removeEventListener('blur', off)
      button.removeEventListener('pointerenter', hover)
      button.removeEventListener('pointerleave', off)
      button.removeEventListener('keydown', key)
    }
  }, [size])
  return (
    <span ref={ref} style={{ display: 'flex' }}>
      {children}
      {size === 16 &&
        anchor &&
        createPortal(
          <span
            className={ui + '-sidebar-tip'}
            role="tooltip"
            style={{
              top: Math.max(20, Math.min(anchor.top + anchor.height / 2, window.innerHeight - 20)),
              left: Math.max(8, Math.min(anchor.right + 8, window.innerWidth - 180)),
            }}
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  )
}

export function Navigation({
  title,
  labels,
  id,
  tab,
  select,
}: {
  title: string
  labels: [string, string]
  id: string
  tab: number
  select: (tab: number) => void
}) {
  const tabs = useRef<HTMLDivElement>(null)
  return (
    <header className={ui + ' ' + ui + '-home ' + ui + '-home-head'}>
      <h1>{title}</h1>
      <div
        role="tablist"
        ref={tabs}
        aria-label={title}
        onKeyDown={(e) => {
          if (e.defaultPrevented || e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
          const i = ({ ArrowLeft: 1 - tab, ArrowRight: 1 - tab, Home: 0, End: 1 } as Record<string, number>)[
            e.key
          ]
          if (i === undefined) return
          e.preventDefault()
          select(i)
          tabs.current?.querySelectorAll('button')[i]?.focus()
        }}
      >
        {labels.map((label, i) => (
          <button
            key={label}
            type="button"
            role="tab"
            tabIndex={tab === i ? 0 : -1}
            aria-selected={tab === i}
            id={id + 'tab' + i}
            aria-controls={id + i}
            onClick={() => select(i)}
          >
            {label}
          </button>
        ))}
      </div>
    </header>
  )
}
