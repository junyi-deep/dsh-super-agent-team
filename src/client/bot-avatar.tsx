import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Action } from './action.tsx'
import { avatarText, faceFor, faces, faceValue, shuffleFace, type Face } from './bot-identity.ts'
import { Glyph, IconAction } from './glyph.tsx'

// Each shell shares the same visor and eye positions, even at 16px.
const shells = {
  orbit: ['#dbeeff', '#62a8ff', '#193965', 'M7 13Q7 10 12 10H24Q29 10 29 15V25Q29 29 24 29H12Q7 29 7 25Z'],
  bear: ['#fcead7', '#eaae75', '#5c3527', 'M5 20Q5 9 18 9T31 20V22Q31 29 21 29H15Q5 29 5 22Z'],
  tune: ['#ffdfef', '#ff83bb', '#542044', 'M6 21Q6 9 18 9T30 21V24Q30 29 22 29H14Q6 29 6 24Z'],
  sprout: ['#d4f6e6', '#54d6a1', '#17473f', 'M5 21Q5 11 18 11T31 21Q31 29 22 29H14Q5 29 5 21Z'],
  crab: ['#ffe4e0', '#ff7865', '#5a2735', 'M6 24Q3 11 15 11H21Q33 11 30 24Q29 28 24 28H12Q7 28 6 24Z'],
  ghost: ['#e4e7ff', '#fcfcff', '#373f85', 'M6 19Q6 6 18 6T30 19V29L24 26L18 30L12 26L6 29Z'],
  sun: ['#fff2cf', '#ffbf38', '#663908', 'M6 20A12 11 0 1 1 30 20A12 11 0 1 1 6 20'],
  bunny: ['#efe2ff', '#bf9bf6', '#442871', 'M5 22Q5 12 18 12T31 22Q31 30 18 30T5 22Z'],
  frog: [
    '#eaf5cd',
    '#acd549',
    '#314a21',
    'M6 16V12A6 6 0 0 1 17 9H19A6 6 0 0 1 30 12V16Q34 29 22 29H14Q2 29 6 16Z',
  ],
  fox: [
    '#ffe7d0',
    '#ff9445',
    '#642e1c',
    'M6 15L5 6Q5 4 7 5L14 10Q18 9 22 10L29 5Q31 4 31 6L30 15Q34 24 25 28Q18 32 11 28Q2 24 6 15Z',
  ],
  bee: ['#ffefbe', '#ffda58', '#493923', 'M5 20Q5 9 18 9T31 20Q31 30 18 30T5 20Z'],
  cat: [
    '#d4f0fb',
    '#68cee7',
    '#174259',
    'M6 16L7 7Q7 5 9 6L14 10H22L27 6Q29 5 29 7L30 16Q33 29 21 29H15Q3 29 6 16Z',
  ],
} as const

function Trim({ kind }: { kind: Face['id'] }) {
  switch (kind) {
    case 'orbit':
      return (
        <>
          <path d="M18 11V6M8 16H6Q3 16 3 19V21Q3 24 6 24H8M28 16H30Q33 16 33 19V21Q33 24 30 24H28" />
          <circle cx="18" cy="5.5" r="2.5" />
        </>
      )
    case 'bear':
      return (
        <>
          <circle cx="9" cy="10" r="5" />
          <circle cx="27" cy="10" r="5" />
          <circle cx="9" cy="10" r="2" stroke="none" fill="#fff2e4" />
          <circle cx="27" cy="10" r="2" stroke="none" fill="#fff2e4" />
        </>
      )
    case 'tune':
      return (
        <>
          <path d="M5 20V17A13 12 0 1 1 31 17V20" fill="none" strokeWidth="2.6" />
          <rect x="2" y="16" width="6" height="10" rx="3" />
          <rect x="28" y="16" width="6" height="10" rx="3" />
        </>
      )
    case 'sprout':
      return <path d="M18 12Q9 13 9 6Q17 5 18 12Q18 4 27 4Q27 12 18 12Z" />
    case 'crab':
      return (
        <path d="M9 18Q-1 13 5 5L8 10L12 7Q14 13 9 18ZM27 18Q37 13 31 5L28 10L24 7Q22 13 27 18ZM8 24L4 28M28 24L32 28" />
      )
    case 'sun':
      return <path d="M18 3V5M8 6L10 8M28 6L26 8M3 13L5 14M33 13L31 14M2 22H4M34 22H32" strokeWidth="2.5" />
    case 'bunny':
      return (
        <>
          <path d="M9 16Q4 4 10 3Q15 2 16 14M20 14Q21 2 26 3Q32 4 27 16" />
          <path d="M11 7L12 12M25 7L24 12" fill="none" stroke="#fff" strokeWidth="2.5" />
        </>
      )
    case 'bee':
      return (
        <>
          <path d="M14 11L10 5M22 11L26 5" />
          <circle cx="10" cy="5" r="1.7" />
          <circle cx="26" cy="5" r="1.7" />
        </>
      )
    default:
      return null
  }
}

export function BotAvatar({ id, avatar, size }: { id: string; avatar?: string; size: number }) {
  const face = faceFor(id, avatar)
  if (!face)
    return (
      <span
        className="sat-bot-avatar sat-bot-letter"
        style={{ width: size, height: size, fontSize: size * 0.55 }}
        aria-hidden
      >
        {avatarText(avatar || '')}
      </span>
    )
  const [bg, body, ink, shape] = shells[face.id]
  return (
    <svg aria-hidden className="sat-bot-avatar" width={size} height={size} viewBox="0 0 36 36">
      <rect width="36" height="36" rx="10" fill={bg} />
      <g fill={body} stroke={ink} strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
        <Trim kind={face.id} />
        <path d={shape} />
        {face.id === 'fox' && (
          <path d="M7 21Q18 25 29 21Q28 27 18 29Q8 27 7 21" fill="#ffefd9" stroke="none" />
        )}
        {face.id === 'frog' && <path d="M10 11H13M23 11H26" strokeWidth="2.4" />}
        {face.id === 'cat' && <path d="M3 19L6 20M3 24L6 23M33 19L30 20M33 24L30 23" />}
        {face.id === 'bee' && <path d="M14 10V12M18 9V12M22 10V12" strokeWidth="2.5" />}
      </g>
      <rect x="8" y="14.5" width="20" height="11" rx="5.5" fill={ink} />
      <path
        className="sat-bot-eyes"
        d="M14 18.5V21.5M22 18.5V21.5"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function BotAvatarEditor({ id, avatar }: { id: string; avatar: string }) {
  const [value, change] = useState(avatar)
  const [open, expand] = useState(false)
  const face = faceFor(id, value)
  const label = face?.name || value
  const group = useId()
  const control = useRef<HTMLDivElement>(null)
  const closeOnEscape = (e: KeyboardEvent) => {
    if (!open || e.key !== 'Escape' || e.nativeEvent.isComposing) return
    e.stopPropagation()
    expand(false)
    control.current?.querySelector('button')?.focus()
  }
  return (
    <>
      <input type="hidden" name="avatar" value={value} />
      <div className="sat-face-control" ref={control} onKeyDown={closeOnEscape}>
        <Action
          type="button"
          aria-label={(open ? '收起头像选择' : '更换头像') + ' · ' + label}
          aria-expanded={open}
          aria-controls={group}
          onClick={() => expand(!open)}
        >
          <BotAvatar key={face?.id} id={id} avatar={value} size={44} />
          <Glyph name="down" />
        </Action>
        <Action
          type="button"
          className="sat-icon"
          aria-label="随机换一个头像"
          onClick={() => change(faceValue(shuffleFace(face)))}
        >
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden fill="currentColor">
            <rect
              x="3"
              y="3"
              width="14"
              height="14"
              rx="3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle cx="7" cy="7" r="1.45" />
            <circle cx="10" cy="10" r="1.45" />
            <circle cx="13" cy="13" r="1.45" />
          </svg>
        </Action>
        <span role="status" className="sat-face-live">
          当前头像 {label}
        </span>
      </div>
      <div className="sat-face-picker" id={group} hidden={!open} onKeyDown={closeOnEscape}>
        <div
          className="sat-face-options"
          role="group"
          aria-label="选择主控头像"
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
            if (!step) return
            e.preventDefault()
            const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
            const next = buttons.indexOf(e.target as HTMLButtonElement) + step
            buttons[(next + buttons.length) % buttons.length]?.focus()
          }}
        >
          {faces.map((f) => (
            <Action
              key={f.id}
              type="button"
              aria-label={'选择头像 · ' + f.name}
              aria-pressed={f === face}
              tabIndex={f === (face ?? faces[0]) ? 0 : -1}
              onClick={() => change(faceValue(f))}
            >
              <BotAvatar id={id} avatar={faceValue(f)} size={32} />
            </Action>
          ))}
        </div>
        <div className="sat-face-custom">
          <input
            aria-label="头像文字"
            placeholder="自定义文字或表情"
            value={face && value.trim() ? '' : value}
            onChange={(e) => change(e.target.value)}
            maxLength={24}
          />
          <IconAction name="restore" label="恢复默认头像" onClick={() => change('')} />
        </div>
      </div>
    </>
  )
}
