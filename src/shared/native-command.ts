// Distinct spellings survive draft persistence and DSH's own slash-command
// adjudication. Only the destination session turns them back into native text.
export function commandName(value: string) {
  const name = value.replace(/^\//u, '')
  if (!/^[\p{L}\p{N}_$][\p{L}\p{M}\p{N}_.:@+$/-]{0,191}$/u.test(name)) return
  if (name.endsWith('/') || name.includes('//') || name.split('/').includes('..')) return
  return name
}
export function commandToken(provider: string, name: string) {
  return '/' + provider + ':' + name
}
export function parseToken(value: string) {
  const match = /^\/(acp-[a-z0-9_.-]{1,80}):([^\s]+)$/iu.exec(value)
  if (!match || commandName(match[2]!) !== match[2]) return
  return { provider: match[1]!, name: match[2]! }
}
export function nativeSpelling(_provider: string, name: string) {
  // The live ACP catalog owns the spelling. A Codex profile can have any
  // route id, and commandBlocks verifies this exact token before dispatch.
  return name.startsWith('$') ? name : '/' + name
}

export function unwrapCommand(provider: string, text: string) {
  const token = text.split(/\s/u, 1)[0]!
  const route = parseToken(token)
  if (!route) return
  if (route.provider !== provider) return false
  return nativeSpelling(provider, route.name) + text.slice(token.length)
}
