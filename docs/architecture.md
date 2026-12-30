# 架构与工具

本文描述拆分版源码。市场上的历史合并版 0.11.1 将 ACP 和团队功能放在同一个安装包中。拆分后，两包共享源码仓库与部分编译期类型，每包都有独立的版本、入口、样式和运行清单。构建和分发方法见[发布与更新](releases.md)。

## 两个入口

| 范围 | Super Agent Team | Agent Bridge |
| --- | --- | --- |
| 安装包 | `dsh-super-agent-team` | `dsh-agent-bridge` |
| Host 源码与产物 | [index.ts](../src/host/index.ts) → `lib/host/index.js` | [bridge.ts](../src/host/bridge.ts) → `lib/host/bridge.js` |
| Client 源码 | [index.tsx](../src/client/index.tsx) → Agent 团队 | [bridge.tsx](../src/client/bridge.tsx) → Agent 内核 |
| Typert 命名空间 | [superAgentTeam](../src/shared/remote.ts) | [agentBridge](../src/shared/bridge-remote.ts) |
| 宿主服务 | `superAgentTeamRemote` | `agentBridgeRemote` |
| DSH 工具 | `super_team` | `super_team_history` |
| 存储域 | `super_agent_team` | `super_agent_threads` |

两个客户端分别输出到各自包的 `lib/client.js`。Team 不打包 ACP、CLI 桥接程序或 Agent 设置页，运行依赖只有 `zod` 和宿主提供的接口。Bridge 不加载团队状态或调度器。它的 `snapshot` 按共享结构返回会话目录和空团队数据。两个入口均可在另一包缺席时启动。构建时检查 Host 模块边界，[分发检查](../scripts/verify-plugins.mjs)另行校验入口、依赖和补丁。

## 可选协作

- Team 单装时，DSH 原生会话直接通过宿主模型目录与会话控制器工作。桥接入口缺席时，已绑定外部内核的成员保留原身份，不能改用其他内核补发。
- Bridge 在 `dshAcp` 可用时提供本机 Cordis 服务 [agentBridgeV1](../src/shared/bridge.ts)。Team 按需查询它，核对外部内核类型、模型选择和实际会话绑定，再派发到已有会话。回合结束后复核原生审批记录并同步子代理。审批结果无法核实时暂停自动交付。该服务与客户端导航 `agentBridgeNavigation` 都随提供方生命周期撤销。
- 两包分别注册 `agent/pre-step`。Bridge 负责内核绑定、接续摘要、原生命令转发和一次性模型委派。Team 处理明确的编队、主控消息和成员通讯录。Team 跳过原生命令和委派标记，普通会话引用只提供上下文。[入口测试](../test/bridge-host.test.ts)覆盖单装、两种加载顺序、重复投递和卸载。
- 自定义 IM 只预留宿主内的 [superAgentTeamTasksV1](team-extension.md)。受信任的 IM 插件负责账号、权限、联系人或群组与原会话的映射、显式派工和回信。Team 不监听网络，不恢复历史 `superAgentTeamInbox` 服务。外部需求须经所有者确认，回执查询只暴露受限状态。

## ACP 集成

Agent Bridge 在构建时从开发依赖读取固定版本的 [DSH ACP Adapter](https://github.com/zaimokuza-yoshiteru/dsh-acp-adapter)，将适配器、兼容处理及许可文件放进预编译包。DSH Loader 通过 [Bridge 补丁](../plugins/agent-bridge/cordis.patch.yml) 创建 `sat-acp` 条目。配置、权限流程、会话绑定、恢复和原生子代理沿用适配器实现。DSH 0.4 从工作区的默认环境读取主目录，每次刷新重新解析。宿主已有上游独立适配器时，内置条目让出注册权。

构建时把 ACP 客户端和样式合并到 Bridge，并将配置表单命名空间绑定到 `sat-acp`、插件详情入口绑定到 `dsh-agent-bridge`。构建校验上游版本、依赖和两处绑定。仅在 DSH 提供该条目配置时挂载此界面。首次启动时通过 ConfigEditor 初始化缺失的 agents 字段。显式空列表和已有的自定义配置保留。

Codex 和 Claude 的桥接程序及许可文件随包写入 `lib/bridges`。Pi 通过 `pi-acp` 调用 Pi RPC，OpenCode 使用原生 `opencode acp`。本机 CLI 和登录由用户自行管理。启动时 `acp-run` 使用宿主 Node 和 ACP 子进程服务，按配置路径或 PATH 查找 CLI。找不到时停止启动。扫描和重试入口只向所有者开放，符合条件的内核才会发起握手。

## 团队运行路径

| 场景 | 运行行为 |
| --- | --- |
| P1 [工作台](desk.md#总览与审批) | 看板由团队快照投影，聚合运行状态、当前步骤、耗时和待处理事项。已读进度按工作区、主控、需求和交付版本记录。聊天与成员图复用原会话及原画布。 |
| P2 [来源与补充](desk.md#从会话发起和补充需求) | 通过来源会话和工作区 ID 核验归属，按请求键和内容摘要防重复。规划中的补充合并为下一轮，保留原步骤。中断时待用户核对，不自动重放。 |
| P3 [验收](desk.md#查看成果和复验) | 交付有独立版本，批注、退回和终验核对对应版本。退回保留执行证据，沿步骤依赖重新验证下游。无关交付继续保留。 |
| P4 [主控接手](desk.md#主控接手与修复) | 已授权的内部执行失败由独立主控限时核对。只有符合条件的原执行者可在原会话内自动修复一次。权限被拒、结果不明或超过限额时交回所有者。 |
| P6 [项目、记忆与用量](projects.md) | 已验收需求产生的记忆建议经用户采纳后生效，支持有效期。模板复用角色和目标，重新选择会话。用量按可核对的规划、诊断、执行和返工记录统计。 |

P5 暂缓。原有跨工作区协作、[并行方案](parallel.md)和[工作流](workflows.md)仍由 Team 提供。Engine 在 DSH 存储域中顺序写入，投递前持久化运行标识，重启后核对相同回合。各团队共享执行租约和并发上限。任务按[主任务、交付物与步骤](task-structure.md)组织，Board 处理依赖、优先级、互斥、审批、角色、消息和等待。

## super_team

Team 在原生 DSH 注册同名工具。支持 DSH 工具桥且获准访问的外部会话也可以调用。无需额外监听端口。调用身份来自运行中的 Agent，模型无法传入其他会话作为调用者。会话在执行某个团队委派时只能操作该团队。

```json
{"action":"list"}
```

返回本会话可操作的团队、成员、任务、近期消息与可见提供商。按返回的 ID 传参。以下示例中的标识均为占位符。

```json
{"action":"task","team":"TEAM","sid":"WORKER","title":"检查接口","text":"核对输入和响应","files":["src/api"],"review":"human"}
```

```json
{"action":"message","team":"TEAM","sid":"WORKER","task":"TASK","text":"补充错误响应示例"}
```

```json
{"action":"wait","team":"TEAM","deps":["TASK"],"minutes":20,"flag":false}
```

wait 完成登记后，调用者应结束当前轮。flag 为 true 表示任一完成就通知。消息省略 sid 时仅留言，指定星号会请求全员唤醒。assign 可以修改未执行任务的 sid 和 deps。report 提交当前执行者的结果，flag 为 true 表示失败。approve 与 reject 只允许指定成员处理代理验收。spawn 必须指定团队已授权的 provider 和 model。用户可以通过配置限制成员数、时间、并行、深度、重试和自动消息跳数。

缺少 MCP 工具桥的内核可以执行分配的任务和返回结果。显式的「请主代理规划」只接受严格校验的 JSON 任务列表。after 使用前置任务在本次列表内从零开始的下标。普通聊天文本不会被当作命令执行。

## 存储与边界

Team 在宿主 `super_agent_team` 域中保存团队、需求、成员引用、调度队列、交付和批注版本、幂等回执、项目与已确认记忆。这些记录可能包含敏感内容。主控与成员用原生会话 ID 和工作区 ID 引用。跨目录成员默认只读，需要显式授予协作权限才能派发。工作台的阅读位置和草稿按宿主签发的匿名标识分开，草稿保留在当前浏览器标签页，12 小时后过期，长期已读标记只存版本号。

Bridge 在 `super_agent_threads` 域保存接续关系。ACP 绑定、原生账户和模型配置保留在各自原系统中。卸载 Bridge 不会把外部成员替换为 DSH 成员。旧版 `sat-acp` 条目名或配置缺失可能影响已有绑定，迁移检查发现风险时会暂停初始化，详见[迁移说明](migration.md)。

Bridge 通过 ACP Adapter 的 `recoverySnapshot` 核对父会话绑定，以 `activityPage` 的同一快照匹配工具事件。Codex 按线程 ID 关联 spawnAgent 与 wait。OpenCode 同时校验父会话、子会话、结果中的任务 ID、完成态及截断标记。仅成功记录才会生成确定性 ID 的 DSH 单次只读会话。先校验并持久化子记录，再更新父目录。重开父会话可以修复未完成的发布。读取最多 6400 条修订，超出时放弃本次投影。无法确认状态的外部活动保留在原会话。插件不会补造 DSH 子会话、用量或工具记录。

当前按单宿主、单用户设计。状态更新采用串行写入和整份快照，长期大量任务会增加存储和刷新成本。活跃页面定期拉取工作区数据，多进程并发驱动同一个数据目录不在支持范围内。成员权限控制编排动作，不能消除共享模型上下文中已有的信息。
