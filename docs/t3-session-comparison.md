# 多 Agent 会话管理能力对照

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
