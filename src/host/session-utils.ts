export function need<T>(v: T | null | undefined | false, error = '缺少有效参数'): T {
  if (!v) throw Error(error)
  return v
}

// A missing reset time needs a deliberate wake. Only structured provider
// failures count, never text written by an assistant or returned by a tool.
export function quotaUntil(
  error: { code: string; status?: number; providerRetryAfterMs?: number },
  at: number,
) {
  if (error.code !== 'RATE_LIMIT' && error.status !== 429 && error.code !== 'QUOTA_EXCEEDED') return
  const ms = error.providerRetryAfterMs
  if (ms === undefined || !Number.isFinite(ms) || ms < 0 || at + ms > 8640000000000000) return 0
  return Math.ceil(at + ms)
}

export function cleanReport(value: string) {
  return value
    .replace(/\b(?:sk-|ghp_|github_pat_|xox[baprs]-)[a-zA-Z0-9_-]{12,}/g, '[redacted]')
    .replace(
      /(\b(?:bearer|api[_-]?key|token|password|secret)["']?\s*[:=]?\s*["']?)[\w.+/=-]{10,}/gi,
      '$1[redacted]',
    )
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[redacted]')
}
