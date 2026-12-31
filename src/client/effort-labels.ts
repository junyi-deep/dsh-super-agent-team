const names = new Map([
  ['default', '默认'],
  ['none', '无'],
  ['off', '关闭'],
  ['minimal', '极低'],
  ['low', '低'],
  ['medium', '中'],
  ['high', '高'],
  ['xhigh', '极高'],
  ['max', '最高'],
  ['ultra', '超强'],
  ['persistent', '持续推理'],
  ['auto', '自动'],
  ['adaptive', '自适应'],
])

function level(value: string) {
  return value
    .toLowerCase()
    .replace(/[ _-]/g, '')
    .replace(/^extrahigh$/, 'xhigh')
}

// Keep provider-defined captions and opaque ids intact, even when just one
// happens to match a standard level. Pi prefixes its own levels with "Thinking:".
export function chineseEffortName(id: string, name: string) {
  const key = level(id)
  return key === level(name.replace(/^thinking:\s*/i, '')) ? (names.get(key) ?? name) : name
}
