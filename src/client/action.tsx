import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ButtonHTMLAttributes } from 'react'

// DSH portals the bubble above the zoom transform and scrolling flyouts.
export function Action({ title, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const hint = title || props['aria-label']
  const button = <button {...props} />
  return hint ? (
    <Tooltip portal side="top" delayMs={100} focusDelayMs={0} label={hint} maxWidth={320}>
      {button}
    </Tooltip>
  ) : (
    button
  )
}

export function Disclosure({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <Tooltip label={'展开或收起 · ' + title} portal side="top" delayMs={100}>
      <summary>{children}</summary>
    </Tooltip>
  )
}
