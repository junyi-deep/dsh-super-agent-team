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
