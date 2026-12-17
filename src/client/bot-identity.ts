// Ordering is part of the fallback for pre-existing teams. Keep this set stable
// so moving a card, editing the handle or restarting DSH never changes its face.
export const faces = [
  { id: 'orbit', name: '星环' },
  { id: 'bear', name: '奶糖熊' },
  { id: 'tune', name: '音浪' },
  { id: 'sprout', name: '新芽' },
  { id: 'crab', name: '珊瑚蟹' },
  { id: 'ghost', name: '小幽灵' },
  { id: 'sun', name: '小太阳' },
  { id: 'bunny', name: '月兔' },
  { id: 'frog', name: '青蛙' },
  { id: 'fox', name: '橘狐' },
  { id: 'bee', name: '蜜蜂' },
  { id: 'cat', name: '蓝猫' },
] as const

export type Face = (typeof faces)[number]
export const faceValue = (face: Face) => 'sat/avatar:' + face.id

export function faceFor(team: string, avatar?: string) {
  const text = avatar?.trim()
  // Only exact preset keys are reserved. Other values are user-authored text.
  if (text) return faces.find((face) => text === faceValue(face))
  // Team IDs are random UUIDs. Hash the entire ID for older short IDs too.
  let hash = 2166136261
  for (let i = 0; i < team.length; i++) hash = Math.imul(hash ^ team.charCodeAt(i), 16777619)
  return faces[(hash >>> 0) % faces.length]!
}

export function shuffleFace(current?: Face) {
  const options = faces.filter((face) => face !== current)
  return options[Math.floor(Math.random() * options.length)]!
}

const graphemes =
  typeof Intl.Segmenter === 'function' && new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function avatarText(avatar: string) {
  const text = avatar.trim()
  if (/^[a-z0-9]{2}/i.test(text)) return text.slice(0, 2)
  return graphemes ? graphemes.segment(text).containing(0)?.segment : Array.from(text)[0]
}
