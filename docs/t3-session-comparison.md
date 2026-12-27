# 多 Agent 会话管理能力对照

## 拆分后的 Agent Bridge 与 T3 Code

对照 [T3 Code main 的固定提交](https://github.com/pingdotgg/t3code/commit/5560c5f682e047909de5552e6415d6c894ce5a02) 和 [Agent Bridge 0.1.0-rc.3](../plugins/agent-bridge/package.json) 的源码。T3 的 Claude Code 路径直接使用 Claude Agent SDK，Codex 路径调用 app-server。Bridge 在 DSH 会话中使用随包构建的 [ACP 适配器](../scripts/build-adapter.mjs)，本文按 `@zaimokuza/dsh-acp-adapter@0.3.0-rc.2.2` 核对。用户只安装 Bridge 也可使用下表的会话能力。组队、计划审批和任务恢复属于 Team。

| 用户操作 | T3 Code 的实现 | Bridge 的行为和限制 |
| --- | --- | --- |
| 继续上次对话 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L3126-L3131) 保存并恢复原生会话 ID，[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L9380-L9424) 用 `thread/resume` 续接原线程。 | [Bridge](../src/host/bridge.ts) 校验原会话的内核配置。内置适配器的 `runtime/session/session-runtime.js` 优先调用 `session/resume`，其次按能力调用 `session/load`。二者都缺失时不能保证续接。切换配置要[另开一段](threads.md)，不能共用旧绑定。 |
| 接回 CLI 历史 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L1634) 检查外部追加，[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L4823-L4860) 可读取原线程。 | [历史搜索](../src/host/history.ts) 遇到已绑定记录会回到原会话。Claude Code 和 Codex 支持[按原 ID 恢复](session-import.md)，并在原生记录面板增量读取可见消息。也可选择复制摘录。 |
| 确认剩余上下文 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L15357) 结合流式用量和压缩信息，[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L6508) 接收 `thread/tokenUsage/updated`，另有[主动压缩](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L10402)。 | 依据 ACP 上报显示占用。[本地 Claude 用量](../src/host/claude-usage.ts) 只统计匹配工作目录、会话 ID 的消息，去重后得到累计消耗。累计消耗不能直接推算上下文余量。内核公布命令时可提交原生压缩，并检查完成回执。 |
| 断线后判断是否重发 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L1980-L2011) 恢复前检查历史，防止重复提交。Codex 通过原生线程重新取状态。 | [中断恢复](../scripts/acp-recovery.mjs) 对上次进程遗留、已派发且无终态的回合提示「结果未知」。重新连接只能证明连接可用。没有同一回合的完成证据时，先核对外部结果，禁止自动重发写操作。 |
| 点击停止 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L18123-L18165) 中断后等待关闭确认，超时保留强制停止选择。[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L8520) 发送 `turn/interrupt`。 | 适配器 `runtime/session/prompt-lifecycle.js` 请求取消，宽限期内无响应才关闭仍属于该回合的连接。关闭传输无法证明上游动作已撤销。Bridge 没有 T3 同等的原生进程强停确认。 |
| 批准、拒绝或回答问题 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L15910-L16012) 区分提问和退出计划模式。[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L7489-L8011) 按命令、文件、权限和用户输入分别处理。 | 依赖 ACP 实际发出的权限和表单请求。[合成检查](../scripts/check-acp-decisions.mjs) 覆盖单选、多选、自填、拒绝和取消。无拒绝选项时取消，非法答案不提交。不能推定所有内核版本都发布这些表单，也不能跨重启替用户回答。 |
| 搜索和调用技能 | [Claude](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/provider/Drivers/ClaudeSkills.ts) 读取技能元数据，[调度逻辑](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/provider/Drivers/ClaudeSkillDispatch.ts#L24-L65) 区分引用与命令。[Codex](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L2948) 按工作目录查询 `skills/list`，再匹配[正文中的技能引用](https://github.com/pingdotgg/t3code/blob/5560c5f682e047909de5552e6415d6c894ce5a02/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L554-L568)。 | 在 DSH 输入 `/`，显式选择内核与命令。[目录](../src/client/native-directory.ts) 以当前连接公告为准，包括空目录。[发送](../scripts/acp-command-bridge.mjs) 校验来源、原始参数和连接。普通正文和引用中的 `$name` 不自动触发 Bridge 命令。 |

### 自定义配置的技能隔离

Codex 配置取名 `work` 时，选择 `$review` 后草稿保留 `/acp-work:$review`，发给该配置的指令仍为 `$review`。同名 DSH 命令和内核的 `/review` 保持独立。切换目标或重连后，旧连接的选择不能直接派发。

[冷启动预览](../src/host/local-commands.ts) 只用于搜索提示。对采用标准启动方式的 Claude、Codex 别名配置，只读当前项目工作目录的常规资源，排除用户目录与上级目录。遇到[自定义启动方式、环境覆盖](../src/host/acp-defaults.ts)或无法核实的外部适配器，跳过本机文件扫描。连接后以当前配置实际公布的目录为准。相关测试见[目录隔离](../test/local-commands.test.ts)和[命令选择与发送](../test/native-commands.test.ts)。

### 拆分版验证记录

T3 Code 侧按上面的固定提交做源码对照，未启动 T3。DSH 侧使用 macOS、Tauri 核心 0.3.0-rc.4 和拆分后的两个候选包。

- 在隔离的 DSH 核心中，先用合并版 0.11.1 启动 Claude Code 对话，再升级并使用真实模型续问。确认原生会话 ID 未变，模型能正确引用上一轮回复。
- 在桌面端由 Claude Code 主控创建一名 Codex 成员并派工。成员真实回复后，主控完成汇总，工作台记录第 2 版终验。退出应用，安装同版界面修正，再冷启动。直接在成员会话追问，提示中不提供上一轮答案。Codex 原线程正确复述并加上指定前缀，工作台没有重复派工。另在原生输入框检查了内核命令分组与中文说明，未逐条执行外部工具。
- 在隔离环境用真实 Codex CLI 和本地模拟模型验证同目录双会话。占用时拒绝接管，释放后可按相反顺序恢复并分别续问。未知 ID 不创建替代线程。由其他客户端持有的会话必须先释放写锁。

### 原生会话和子代理

- [协议接入](../scripts/build-child-sessions.mjs) 使用标准 ACP 子代理协商。父子消息、嵌套关系和运行状态在活动面板展示。DSH 原生只读页保存已完成的任务和结果。历史记录不能恢复旧连接的取消权限。
- [运行中追加](../scripts/acp-runtime-bridge.mjs) 以本轮接收回执为准。无法判断结果时不重复发送。上下文占用和压缩结果分别由内核上报。
- [原生分支](../src/host/native-turns.ts) 校验来源、绑定代次和回复游标。选择过去的回合会保留原对话，在分支里继续，不撤销工作区文件。跨内核切换仍采用文字交接。

### Agent Bridge 0.1.0-rc.3 本机验收

macOS 上使用 DSH Tauri 0.3.0-rc.4、Claude Code 2.1.351 和 Codex CLI 0.178.0。使用独立工作区与临时测试对话，保留升级前的全部原生会话绑定。

- 在日常桌面应用新建两个测试会话，分别创建一个子代理。父会话收到正确回执，原生子代理记录可从活动行跳转。Codex 同文流式回答与回执只显示一次。
- 两个内核都确认了单独取消子代理，之前完成的记录保持原状态。Codex 父回合在子代理取消后继续运行，直到隔离宿主退出。重启后界面要求先恢复连接。点击「恢复选项 → 重新连接原会话」后，同一原生会话收到新消息并正常回复。原生记录中本轮只派发过一次子代理，重连前被拦截的消息没有补发。
- 在隔离的 Tauri 核心中，先从各 CLI 开始独立对话，再从 DSH 历史页面按原 ID 续接。两侧在原生文件中都有前后两轮输入，追问时能复述原始标记。两个内核在重启后均能恢复对话与子代理记录，并从面板发起原生压缩。
- 同一会话完成两轮后回到第一轮。两个内核均在新分支正确复述首轮标记，界面没有继承第二轮。隔离的回环模型另外核对了逐轮请求内容和末轮分支。
- 运行中追加与父回合停止使用真实 CLI 和本机回环模型。审批隔离、拒绝、表单、嵌套和异常重连使用协议测试及临时存储。未在 Windows 上执行本轮桌面验收。

下方 0.9.0 记录属于拆分前的历史范围。

## 0.9.0 实施结果

| 本机场景 | 已实现的路径 | 边界 |
| --- | --- | --- |
| 会话引用 | [输入框中的会话引用](threads.md)、跨工作区检索、单条文字引用 | 整条引用沿用 DSH 的只读快照和数量上限 |
| 外部会话导入 | [Claude Code、Codex、Pi、OpenCode 历史搜索与导入](session-import.md) | 已绑定时回到原会话。外部记录使用同内核的新会话延续脱敏摘录 |
| 跨内核交接 | [选择内核接续、任意可见文字处派生、连续阅读和历史查找](threads.md) | 每段保留各自的原生会话 ID，团队角色不会自动转移 |
| 委派与子代理 | 选择模型，委派给原生子代理并等待结果，可随父回合停止 | 限本地 DSH 委派。外部内核自发创建的只读子记录仍取决于内核提供的事件 |
| 多模型并跑、跨仓比较 | [多仓独立工作树、差异汇总、按文件混合采纳和部分撤回](parallel.md) | 只接收已登记的 Git 根目录。文件类型和变更大小有限制 |
| 会话与长期任务 | [本机分组、暂缓、额度唤醒、队列、审批超时、事件工作流和恢复](workflows.md) | 使用 DSH 的进程和鉴权。外部事件需由本地集成转发。关闭宿主期间不运行 |

下方记录实施前的对照，用于追溯本次范围。远程机器和跨机器委派不在本版范围内。

## 对照依据

核对日期为 2026-12-16。以 [T3 Code v0.1.16 正式版](https://github.com/pingdotgg/t3code/releases/tag/v0.1.16) 的文档和源码为准，Labs 功能单独标明。DSH 一侧按 0.3.0-rc.1、rc.2 宿主和团队插件本地候选包 0.8.1-rc.2 核对。实际操作验证覆盖 DSH，未在本机运行 T3 Code。

**日常多会话操作已经基本对齐。** 如果目标是复用外部 CLI 历史、在同一线程中接力开发、隔离并行尝试并择优合并，仍有明显差距。已有团队编排可以保留，优先把现有会话、输入框和工作区操作串起来。

## 0.8.x 基线对照

| 使用场景 | T3 Code | DSH 和团队插件 | 判断 |
| --- | --- | --- | --- |
| 在一个窗口里管理多个内核 | [多种内置提供商及通用 ACP](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/providers-acp.md) | [内核选择](../src/client/kernel-picker.tsx)覆盖 DSH、Claude Code、Codex、OpenCode、Pi。沿用 DSH 工作区目录，运行灯和内核图标同时显示 | 常用内核基本对齐。T3 接入范围更广 |
| 查找会话，处理跟进消息 | [跨项目分组、暂缓、唤醒](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/thread-sidebar.md)及[排队、编辑、插话与恢复](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/composer.md)。分组为 Beta | DSH 原生支持会话内容搜索、队列操作。团队[总览](../src/shared/overview.ts)按工作区、标题、内核等筛选，汇总待处理事项。团队暂停和成员等待不等于会话定时唤醒 | 部分对齐。缺跨机器分组、按限额重置唤醒等统一入口 |
| 切换内核后执行技能 | [输入框能调用命令、技能和引用线程](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/composer.md) | [原生输入框](../src/client/native-commands.tsx)开头输入 `/`，按内核和 DSH 分组。同名命令可分别执行，提交时检查当前连接，冷启动有本地预览 | 常用操作基本对齐。未通过 ACP 公布的终端命令不保证可用 |
| 用昨天的 Claude Code 会话继续工作 | [欢迎页](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/welcome-page.md#projects-and-conversation-import)可从 Claude Code、Codex、Pi 导入近期会话，默认范围为近 30 天。每条最多保留 200 条可见消息，省略工具活动、附件 | [自动复用](../src/host/formation.ts)从同一工作区已登记的 DSH 会话中选取。优先匹配标题，排除忙碌、重名及不可用项，自动候选最多 32 条。已知其他工作区会话可手动引用 | 主要缺口。已有绑定的恢复与外部历史导入是两个不同操作 |
| 同一问题交给另一种内核接手 | [同线程交接](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/portable-handoffs.md)在预算内传递历史，可按需回查被省略的记录 | 空白会话可直接切换。已绑定时保留原生绑定，使用 DSH 的交接能力或[新建会话并传递交接说明](../src/host/engine.ts)。历史分叉受内核支持与可验证切点约束 | 部分对齐。缺少贯穿不同内核的统一会话时间线 |
| 一句话分工，子任务并行完成 | [委派子代理](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/subagents.md)支持指定模型、工作树和关联机器。可交互的委派线程与只读原生子代理分开。停止父线程可联停委派任务 | [团队编排](../README.md#使用编排)支持只编队、编队后执行、按依赖派发、成员互发、审批和复核。[原生子代理](../src/host/projection.ts)按不同来源呈现，部分记录只读，Pi 扩展没有统一子记录映射 | 编排目标已覆盖。尚不能保证每个内核都有相同的子会话控制和停止语义 |
| 将同一需求交给两个模型，比较哪版更好 | [一次选多个模型](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/thread-sidebar.md#start-a-thread)可在 Git 项目中分别开线程和工作树 | 当前默认共享目录，[调度器](../src/host/board.ts)通过路径声明和占用检查减少冲突。宿主可装工作树扩展，团队没有统一创建、并跑、比较、采纳流程 | 主要缺口。共享目录适合分工，竞争方案需隔离写入 |
| 前后端跨仓协作 | [多仓项目](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/multi-repo-projects.md)提供仓库发现、工作树与分仓变更查看 | [跨工作区引用](../src/client/session-directory.tsx)保留原工作目录、会话和权限，默认只读，可明确授权协作。能按任务传递结果 | 协作已覆盖。缺团队级跨仓变更汇总、检查点与部分回滚 |
| 将重复任务长期运行 | [Workflows](https://github.com/pingdotgg/t3code/blob/v0.1.16/docs/user/workflows.md) 为 Labs，提供 TypeScript 工作流、计划触发、Webhook、审批、重启恢复 | [宿主调度](../src/host/index.ts)与[回执核验](../src/host/engine.ts)保留任务状态，未确认的执行避免直接重放。宿主退出后无独立常驻调度进程 | 部分对齐。缺跨机器委派、事件触发与持久工作流的一体化管理 |
