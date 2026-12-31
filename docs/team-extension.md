# 自定义 IM 扩展接口 v1

这个接口只供同一 DSH 核心中的受信任插件使用。Team 不监听 IM，不提供网络入口、Webhook、手机端或 GitHub Issue 派活。旧版 superAgentTeamInbox 仍停用。没有 IM 插件时无需设置任何东西。

## 谁保存映射

- IM 插件管理账号登录、平台鉴权、发送人权限、点名、普通会话映射和回信。每个联系人或群可以复用一个原生 DSH 聊天会话。普通消息继续聊天，无需调用 Team。机器人自己的消息应丢弃。
- 负责人在 IM 插件中选择接单主控。多个群可以选择同一个主控。保存 listBots 返回的 botId 和 target，切换工作区、主控或模型之后需要重新核对绑定。收到普通引用不派活，只有明确派工才进入下述接口，同一消息不再提交给普通聊天。
- 一条新需求对应一张 ticket。同一个群允许多张未完成需求。IM 插件持久保存平台原消息、回信地址、来源、绑定、ticket 和 code。引用回复按原消息查找，目标模糊就让发件人选择。禁止用显示名称、最近活跃需求或其他群的编号推测收件人。

## 在 host 中调用

使用 Cordis 可选注入，避免 Team 缺席时影响普通聊天。插件属于宿主信任边界，必须在自己的扩展内验证登录账号、会话和发送人权限。禁止将该服务或其目录原样转发给客户端或模型。安装包从 `dsh-super-agent-team/extension` 导出类型，详见 [team-extension.ts](https://github.com/junyi-deep/dsh-super-agent-team/blob/main/src/shared/team-extension.ts)。

```ts
ctx.inject(['superAgentTeamTasksV1'], scope => {
  const port = scope.superAgentTeamTasksV1
  // 仅限已经通过 IM 鉴权并完成收件人匹配的事件
  async function accept(event, binding) {
    const result = await port.change({
      kind: 'submit', binding, source: event.origin,
      messageId: event.id, text: event.body,
    })
    // 持久保存 result.ticket 后，再在原消息下回执 result.code
    return result
  }
  // 仅提示可能有变化。重新鉴权并按已保存的 ticket 查询，避免广播。
  scope.effect(() => port.onChanged(refreshAuthorizedTickets))
})
```

| 方法 | 约定 |
| --- | --- |
| listBots() | 仅用于插件侧配置。返回 botId、handle、target 与 accepting。 |
| change({ kind: 'submit', source, binding, messageId, text }) | 新建待确认需求，返回 ticket、code、status、done、total 和 duplicate。Team 中的用户确认后才能开始。 |
| change({ kind: 'append', source, binding, ticket, messageId, text }) | 补充至同一需求。正在规划时先排队，等待确认。 |
| change({ kind: 'requestCancel', source, binding, ticket, messageId }) | 请求取消，由 DSH 所有者处理。不得将群里一句同意当作工具授权。 |
| getStatus({ source, binding, ticket }) | 只读状态与步骤数，不调用模型，不返回原对话、文件、工具参数或执行正文。 |
| onChanged(callback) | 注册刷新提示，返回清理函数。可合并提示。回调不带数据，重启后主动查询待跟进的 ticket。 |

source 使用稳定的 connector、tenant、account、kind（dm 或 group）、conversation、可选 thread 和 sender。所有 ID 均为非空字符串，最多 256 字符。使用平台不可变 ID，禁止加入密码、密钥、消息正文或回调 URL。绑定与来源中的 sender 共同限定跟进范围。不同群或不同发送人无法用同一工单继续工作。

每条正文最多 5000 字。超时后使用完全相同的来源、消息 ID 和请求内容重试。重复请求返回原 ticket，变更内容或目标会被拒绝。状态包括 pending（等待确认）、active（执行中）、attention（需处理）、accepted（已验收）、cancelled（已中止）。消息回执和状态回信都由 IM 插件投递，失败时只重试回信。撤销授权后停止投递。成员执行使用按需求隔离的会话，历史主控私聊不会作为对外回执发送。
