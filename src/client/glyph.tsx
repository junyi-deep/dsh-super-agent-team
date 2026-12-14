const paths = {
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
export function Glyph({ name }: { name: keyof typeof paths }) {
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
