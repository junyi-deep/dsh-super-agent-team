# 给 DSH 主控派活

在 DSH 中直接使用主控，只需在原生输入框输入 `@` 选择 Bot。外部插件通过同一个 DSH Host 的 `superAgentTeamInbox` 服务提交需求。两条路径共用团队、主任务编号、执行步骤和终验。在 DSH 内使用不需要新增授权。

本插件没有 IM 长连接、收件回调或 HTTP 监听端口。接入插件负责验证平台身份、筛选消息、持久保存原话题回复地址并实际发送。接入密钥仅允许操作限定来源的需求。禁止将团队管理 RPC 或模型工具接口直接开放给渠道用户。

## 首次接入

1. 在 DSH 中建立团队并核对主控的会话、工作区、内核和成员权限。对外接单建议使用专属团队和专属会话。
2. 进入「Agent 团队 → 总览」，点击主控列表左下方的「接入」，选择「新增授权」。选择主控和私聊或群聊，填写接入插件提供的渠道、租户、账号、会话、真实发送人 ID。话题可选，留空时允许该用户在同一会话的所有话题发起需求。每个工单仍只接受原话题的跟进。
3. 保存并复制仅显示一次的随机密钥。将密钥放入接入插件的安全存储，不能写入仓库、模型消息或日志。团队插件仅持久保存密钥摘要。密钥丢失时撤销原授权，再为新需求创建授权。
4. 接入插件在向默认聊天会话提交消息**之前**决定是否接管。只处理通过验证的真人消息，例如真实点名或明确派工命令。处理前保存本次路由决定，重投时沿用原决定。只有未被接管的消息才走旧聊天路径。

一个授权精确限定一个来源、发送人和 Bot。同一主控对同一发送人不能重复授权或重叠授权。一个群可分别绑定多个主控，每个主控使用独立密钥。主控会话、工作区、内核或模型改变时停止接受该授权的访问，需要重新核对。暂停授权只停止接新单。撤销授权会拒绝后续访问和未领取的投递，不能收回已交给接入插件的内容，也不会自动中断在途任务。

**外部需求默认进入「等我处理」。** 只有所有者确认后才会将请求交给真实主控规划。主控产生的步骤仍需批准，即使团队启用了自动审批。每张外部工单为参与的主控和成员分别创建独立 DSH 会话，沿用对应内核和模型。同一工单的同一成员复用该工单内的会话。工作目录和团队共享资料仍可能相同，保密范围不同应分开建队并隔离工作区。平台回复不会自动携带会话历史、模型输出、工具结果、文件路径或附件。

## Host 服务 v1

公开类型从 `dsh-super-agent-team/intake` 导入，源码位于 `src/shared/intake.ts`。接入插件使用 Cordis 的依赖注入，在自己的 Host 插件入口声明依赖。用可选依赖时需自行处理服务未加载或热更新，不能收到超时就改走普通聊天。

```ts
import type { Context } from '@deepseek-ai/cordis'
import type { BotInbox } from 'dsh-super-agent-team/intake'

export const inject = ['superAgentTeamInbox']

export function apply(ctx: Context) {
  const inbox: BotInbox | undefined = ctx.get('superAgentTeamInbox')
  if (!inbox || inbox.version !== 1) throw Error('接入服务未加载或协议版本不受支持')
  // 在此把 inbox 交给本插件的受信任消息处理器。
}
```

除 `poll(token)` 外，方法均接受一个严格对象，多余字段会被拒绝。标识字段是非空字符串，最多 256 个字符，不能带首尾空白。只有纯文本请求，长度 1 至 5000 个字符。密钥是 64 位小写十六进制字符串，仅供同 Host 的接入插件使用。

| 方法 | 输入 | 返回 |
| --- | --- | --- |
| `listBots` | 来源 | 该授权可见的 Bot 列表，每项含 `botId`、`handle`、`accepting` |
| `accept` | 来源、消息标识、`text`、`replyRef`、可选 `targetBotId` | 接单回执 |
| `append` | 来源、消息标识、`ref`、`text` | 补充回执，归到同一需求 |
| `getStatus` | 来源、`ref` | `ticketId`、`code`、`status`，不启动模型 |
| `requestCancel` | 来源、消息标识、`ref` | 取消申请回执，实际中止由所有者处理 |
| `poll` | 接入密钥字符串 | 下一条回执的 `deliveryId`、`lease`、`replyRef`、`text` 或 `null` |
| `ack` | `token`、`deliveryId`、`lease`、`state` | 成功时无返回值 |

`ref` 可用 `ticketId` 或可读需求编号 `code`。回复原消息时由接入插件从已保存的映射恢复编号，无法唯一确定时请用户点明，禁止猜测最近一单。消息标识包含平台消息的 `messageId` 和 `fromBot: false`。发送人 ID 应从可信事件中读取，不能从正文、机器人昵称或群名称提取。

### 多主控和话题优先级

接入插件可以分别使用各条授权的密钥调用 `listBots` 组成可见目录。新单按以下规则确定唯一主控。

1. 平台确认用户明确点名或选择了某个 Bot 时，使用该授权的密钥并传入 `targetBotId`。该值必须匹配密钥对应的稳定 `botId`，仅在授权范围内生效。正文中的同名字符串不能独立作为身份依据。
2. 无明确目标时省略 `targetBotId`。优先选匹配具体话题的授权，其次是会话范围授权。相同优先级存在多个主控时拒绝创建，要求用户明确选择。暂停中的授权也参与消歧，避免原主控暂停后消息静默转投其他主控。
3. 同一条消息跨 Bot 去重，不能同时交给多个主控。不要遍历密钥试投。后续补充、查询和取消使用原始授权及 `ref`，不随新增授权或主控别名变更重新选路。

### 收件示例

下面四次调用分别来自不同平台事件。示例中的签名、权限和机器人回环检查应由接入插件在调用前完成。

```ts
import type { BotInbox } from 'dsh-super-agent-team/intake'

async function example(inbox: BotInbox, token: string) {
  const source = {
    token, channel: 'internal', tenant: 'tenant-1', account: 'app-1',
    kind: 'group' as const, conversation: 'group-9', thread: 'topic-2', sender: 'member-7',
  }
  const bots = await inbox.listBots(source)
  if (!bots[0]?.accepting) throw Error('主控当前暂停接单')
  const result = await inbox.accept({
    ...source, fromBot: false, messageId: 'event-1', text: '检查支付回调的幂等性',
    replyRef: 'route-1', // 仅在明确点名时另传 targetBotId: bots[0].botId
  })
  const ref = result.ticketId
  await inbox.append({ ...source, ref, fromBot: false, messageId: 'event-2', text: '补充单测' })
  const progress = await inbox.getStatus({ ...source, ref })
  await inbox.requestCancel({ ...source, ref, fromBot: false, messageId: 'event-4' })
  return progress
}
```

- `replyRef` 是接入插件生成的稳定不透明句柄，指向原账号、聊天、话题和原消息。请勿传入 SDK 对象、URL、令牌或临时凭据。
- 回执包含 `ticketId`、`code`、`status` 及 `state`。首次落库为 `accepted`，完全相同的消息重试为 `duplicate`，返回同一工单及当前状态。只在成功返回后确认平台收件。接单回执用作本地确认，向用户发送状态使用下方投递队列，避免重复回复。
- 渠道、租户、账号、会话类型、会话、话题及消息 ID 共同标识一次输入。去重记录与主任务在同一事务提交。请求超时只用原始参数重试。更换动作、正文、发送人、引用或回复目标会被拒绝。即使旧工单已移除，也不能重用该消息开新单。
- 方法拒绝时抛出异常。身份、范围和格式错误需修正来源或授权。规划中暂不接受补充，可在本轮结束后用同一请求重投。禁止把异常堆栈、原始载荷或接入密钥回发到聊天中。读取状态不会创建回执，进度查询的即时答复由接入插件按原查询消息去重。

### 回执与恢复

状态变化会生成简短回执，同一需求尚未领取的连续状态合并为最新一条。终验后，所有者还可在需求详情的「回复」里填写明确允许外发的摘要。发送顺序按同一需求串行，不同需求独立。

```ts
import type { BotInbox } from 'dsh-super-agent-team/intake'

type Delivery = NonNullable<Awaited<ReturnType<BotInbox['poll']>>>
type Outcome = Parameters<BotInbox['ack']>[0]['state']

async function forwardOne(
  inbox: BotInbox,
  token: string,
  replyOnce: (item: Omit<Delivery, 'lease'>) => Promise<Outcome>,
) {
  const item = await inbox.poll(token)
  if (!item) return false
  const { lease, ...reply } = item
  let state: Outcome
  try {
    state = await replyOnce(reply)
  } catch {
    state = 'unknown'
  }
  await inbox.ack({ token, deliveryId: item.deliveryId, lease, state })
  return true
}
```

接入插件按授权轮询，无消息时退避等待并在插件卸载时停止。投递前再次确认原账号、会话、发送人权限和话题仍然有效。使用 `deliveryId` 作为外发幂等键，持久化确认结果，避免因重试重复发送。投递租约为 60 秒，过期后下一次轮询或状态提交将其置为待核对。超时未确定结果时不要再发一遍。

| 上报状态 | 处理 |
| --- | --- |
| `sent`、`duplicate` | 标记送达，重复确认无副作用 |
| `failed` | 平台明确未发送，所有者可以重发，沿用原投递 ID 和新的租约 |
| `unknown` | 结果未知，先核对原话题。确认未送达后才能重发 |
| `stale-route` | 原目标不可用，冻结该需求后续回复，禁止改投群主线或其他聊天 |

确认调用超时可重试同一 `ack`。过期旧租约不能覆盖新一轮的确认。重发只投递已生成的回执，不重新执行需求。重启后仍可通过同一工单查询状态。

## 本地契约测试

在源码仓库运行 `node --import tsx --test test/intake.test.ts`。测试使用真实的团队引擎、授权和存储序列化，模拟平台和模型响应，覆盖重投、并发、写入失败、越权、改绑、审批、超时、撤销和重启。无需连接真实 IM。
