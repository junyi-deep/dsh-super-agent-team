import { Action } from './action.tsx'
const paths = {
  rail: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  board: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1ZM9 4v16m6-16v16',
  robot: 'M7 6h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4v-6a4 4 0 0 1 4-4ZM12 6V2m-1 0h2M8 11v2m8-2v2m-6 3h4M1 11v4m22-4v4',
  stack: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  preview: 'M2 12Q6 5 12 5T22 12Q18 19 12 19T2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  back: 'M20 12H4m6-6-6 6 6 6',
  link: 'M10 14a5 5 0 0 0 7.1 0l3-3a5 5 0 0 0-7-7l-1.8 1.8M14 10a5 5 0 0 0-7.1 0l-3 3a5 5 0 0 0 7 7l1.8-1.8',
  plan: 'M4 19l11-11 3 3L7 22zM13 10l3 3M6 3v6M3 6h6m10-4v5m-2.5-2.5h5M18 16v5m-2.5-2.5h5',
  bell: 'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5l-2 3M10 20a2.5 2.5 0 0 0 4 0M12 2v1',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 15l5 6',
  fold: 'M7 3l5 5 5-5M7 21l5-5 5 5M4 12h16',
  unfold: 'M7 8l5-5 5 5M7 16l5 5 5-5M4 12h16',
  outline: 'M4 4h6v5H4zM7 9v10h5M7 13h5m3 0h5m-5 6h5',
  jump: 'M14 4h6v6M20 4l-10 10m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  graph: 'M3 4h6v5H3zM3 15h6v5H3zM15 9h6v6h-6zM9 6h2q1 0 1 2v8q0 2-1 2H9m3-6h3',
  horizontal: 'M3 8h6v8H3zM15 8h6v8h-6zM9 12h6',
  vertical: 'M8 3h8v6H8zM8 15h8v6H8zM12 9v6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 6 0 0 1 16 0v2',
  restore: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  refresh: 'M20 11a8 8 0 1 0-2 7M20 4v7h-7',
  running: 'M21 12a9 9 0 1 1-9-9',
  idle: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z',
  blocked: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  unknown: 'M6 9a6 6 0 1 1 9 5l-3 1v1M12 20v.1',
  failed: 'M12 3 2 20h20zM12 9v4m0 3v.1',
  cancelled: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM6 18 18 6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
  history: 'M4 11a8 8 0 1 1 2 7M4 5v6h6m2-3v5l3 2',
  focus: 'M3 12h5m8 0h5M12 3v5m0 8v5M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  wake: 'm13 2-10 12h8l-1 8 11-13h-9z',
  edit: 'M4 16 16 4l4 4L8 20H4zM13 7l4 4',
  remove: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6',
  handoff: 'M3 8h17l-5-5M21 16H4l5 5',
  terminal: 'm4 6 6 6-6 6m9 0h7',
  send: 'M12 20V4m-7 7 7-7 7 7',
  fit: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  close: 'M6 6l12 12M18 6 6 18',
  chat: 'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',

  任务: 'M4 6l2 2 4-4M4 16l2 2 4-4M13 6h8M13 16h8',
  成员: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM16 3a4 4 0 0 1 0 8m2 4q4 1 4 6',
  消息: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 3V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5',
  关系: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4m-6 4v-4h12v4',
  审批: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8 12l3 3 5-6',
  设置: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  plus: 'M5 12h14M12 5v14',
  down: 'm6 9 6 6 6-6',
  pause: 'M8 5v14m8-14v14',
  play: 'm6 4 13 8-13 8z',
  check: 'm4 12 5 5L20 6',
  folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
}
const solidPaths = {
  check: 'M6.5 12.5 10 16l7.5-8',
  running: 'M9.5 8 16 12l-6.5 4Z',
  play: 'M8 6.5h8v2l-4 3.5 4 3.5v2H8v-2l4-3.5-4-3.5Z',
  blocked: 'M12 6v6l4 2',
}
export function Glyph({ name, solid }: { name: keyof typeof paths; solid?: boolean }) {
  if (solid && name in solidPaths)
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" className="sat-glyph sat-solid" aria-hidden="true">
        <circle cx="12" cy="12" r="11" fill="currentColor" />
        <path
          d={solidPaths[name as keyof typeof solidPaths]}
          stroke="var(--panel)"
          fill={name === 'running' ? 'var(--panel)' : 'none'}
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  return (
    <svg
      aria-hidden="true"
      className="sat-glyph"
      viewBox="0 0 24 24"
      width="17"
      height="17"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function IconAction({
  name,
  label,
  ...props
}: { name: keyof typeof paths; label: string } & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'name'
>) {
  return (
    <Action type="button" className="sat-icon" title={label} aria-label={label} {...props}>
      <Glyph key={name} name={name} />
    </Action>
  )
}
