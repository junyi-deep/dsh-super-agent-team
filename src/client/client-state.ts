import type { Context } from '@deepseek-ai/cordis'
import { useSyncExternalStore } from 'react'

// Each bundle has its own root controls, floating menus and motion names.
declare const __BRIDGE_UI__: boolean
export const ui = typeof __BRIDGE_UI__ !== 'undefined' && __BRIDGE_UI__ ? 'sab' : 'sat'

export interface BridgeNavigation {
  open(page: 'settings' | 'history'): void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    agentBridgeNavigation: BridgeNavigation
  }
}

export function clientValue<T>(initial: T) {
  let current = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const read = () => current
  const publish = (next: T) => {
    if (Object.is(current, next)) return
    current = next
    for (const listener of listeners) listener()
  }
  return { subscribe, read, publish, useValue: () => useSyncExternalStore(subscribe, read) }
}

// A disappearing optional plugin removes only the shortcuts that point to it.
export function optionalClient<T>(scope: Context, service: string, select: (child: Context) => T) {
  const value = clientValue<T | undefined>(undefined)
  scope.inject([service], (child) => {
    const instance = select(child)
    value.publish(instance)
    child.effect(() => () => {
      if (value.read() === instance) value.publish(undefined)
    })
  })
  return value
}
