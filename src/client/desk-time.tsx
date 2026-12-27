import { useSyncExternalStore } from 'react'
import { elapsed } from './desk-view.ts'

// One shared clock for all visible in-progress cards. Never refetch a board
// or wake a model just to increment an elapsed-time label.
let now = Date.now()
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()
const update = () => {
  now = Date.now()
  for (const notify of listeners) notify()
}
const visible = () => {
  clearInterval(timer)
  if (document.hidden || !listeners.size) return
  update()
  timer = setInterval(update, 1000)
}
function subscribe(notify: () => void) {
  listeners.add(notify)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', visible)
    visible()
  }
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      document.removeEventListener('visibilitychange', visible)
      clearInterval(timer)
    }
  }
}
export function Elapsed({ start }: { start: number }) {
  const time = useSyncExternalStore(subscribe, () => now)
  return <span className="sat-elapsed">{elapsed(start, time)}</span>
}
