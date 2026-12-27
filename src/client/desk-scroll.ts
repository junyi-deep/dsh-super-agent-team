import { useLayoutEffect, type RefObject } from 'react'
import type { DeskStorage } from './desk-storage.ts'

// Keep view coordinates, never a copy of the cards. Hidden panels can emit
// scroll-to-zero while being detached; those should not replace the last view.
export function useDeskScroll(
  ref: RefObject<HTMLElement | null>,
  storage: DeskStorage,
  scope: string,
  active: boolean,
) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !active) return
    const key = ['scroll', scope]
    const saved = storage.get<{ x: number; y: number }>(key)
    el.scrollLeft = saved && Number.isFinite(saved.x) ? saved.x : 0
    el.scrollTop = saved && Number.isFinite(saved.y) ? saved.y : 0
    let pending: ReturnType<typeof setTimeout> | undefined
    let position: { x: number; y: number } | undefined
    const save = () => {
      clearTimeout(pending)
      if (position) storage.set(key, position)
      position = undefined
    }
    const remember = () => {
      if (!el.getClientRects().length) return
      position = { x: el.scrollLeft, y: el.scrollTop }
      clearTimeout(pending)
      pending = setTimeout(save, 120)
    }
    el.addEventListener('scroll', remember, { passive: true })
    window.addEventListener('pagehide', save)
    return () => {
      el.removeEventListener('scroll', remember)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [ref, storage, scope, active])
}
