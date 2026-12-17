// Claude CLI reduces multiple upstream 413s to the same attachment advice.
// Only replace that known fallback on SDK error frames. Preserve provider
// diagnostics, model output, tool results, and genuine size-limit messages.
export function clarifyClaudeError(frame) {
  const fallback =
    'Request too large (max 32MB). Accumulated images and attachments in the conversation pushed the request over the limit. Remove older images or compact the conversation.'
  const note =
    '请求被拒绝（413）。Claude 未返回具体原因。请检查请求体和附件大小，以及 MCP 工具名（含服务前缀）是否超过 64 个字符。'
  if (frame?.type === 'result' && frame.is_error && frame.result === fallback)
    return { ...frame, result: note }
  if (frame?.type !== 'assistant' || frame.error !== 'invalid_request') return frame
  const content = frame.message?.content
  if (content?.length !== 1 || content[0]?.type !== 'text' || content[0].text !== fallback) return frame
  return { ...frame, message: { ...frame.message, content: [{ ...content[0], text: note }] } }
}
