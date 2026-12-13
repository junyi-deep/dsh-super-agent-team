// Local ACP peer for integration tests. No network, tools or model calls.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
const send = (value) => console.log(JSON.stringify({ jsonrpc: '2.0', ...value }))
const pending = new Map()
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result: reply } = JSON.parse(line)
  if (!method && pending.has(id)) {
    const prompt = pending.get(id)
    pending.delete(id)
    const allowed = reply?.outcome?.optionId === 'allow'
    send({
      method: 'session/update',
      params: {
        sessionId: prompt.sessionId,
        update: { sessionUpdate: 'tool_call_update', toolCallId: id, status: allowed ? 'completed' : 'failed' },
      },
    })
    send({
      method: 'session/update',
      params: {
        sessionId: prompt.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: allowed ? '已允许一次' : '未执行' },
        },
      },
    })
    send({ id: prompt.id, result: { stopReason: 'end_turn' } })
    continue
  }
  if (id == null) continue
  let result = {}
  if (method === 'initialize')
    result = {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      agentInfo: { name: 'fixture', version: '1.0.0' },
    }
  if (method === 'session/new') result = { sessionId: randomUUID() }
  if (method === 'session/prompt') {
    if (JSON.stringify(params.prompt).includes('SAT_PERMISSION')) {
      const toolCallId = randomUUID()
      const toolCall = {
        toolCallId,
        title: '本地审批测试',
        kind: 'execute',
        status: 'pending',
        rawInput: { command: 'echo fixture' },
      }
      pending.set(toolCallId, { id, sessionId: params.sessionId })
      send({
        method: 'session/update',
        params: { sessionId: params.sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } },
      })
      send({
        id: toolCallId,
        method: 'session/request_permission',
        params: {
          sessionId: params.sessionId,
          toolCall,
          options: [
            { optionId: 'allow', kind: 'allow_once', name: '允许一次' },
            { optionId: 'deny', kind: 'reject_once', name: '拒绝' },
          ],
        },
      })
      continue
    }
    if (process.argv.includes('--children')) {
      const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } })
      const subagentSessionId = randomUUID()
      update(params.sessionId, {
        sessionUpdate: 'subagent_spawned',
        subagentSessionId,
        capabilities: { cancel: false, close: false },
        name: '接口检查',
        task: '核对登录参数',
      })
      update(subagentSessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: '参数一致' },
      })
      update(params.sessionId, { sessionUpdate: 'subagent_state_update', subagentSessionId, state: 'completed' })
    }
    send({
      method: 'session/update',
      params: {
        sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '联调检查已完成。' } },
      },
    })
    result = { stopReason: 'end_turn' }
  }
  send({ id, result })
}
