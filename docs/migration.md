# 安装来源和数据迁移

## 已安装独立的 Agent Bridge

本仓库继续更新 Team。旧索引中 Bridge 0.2.0 及更早版本保留原 Git 提交，后续版本使用 [Agent Bridge 独立索引](https://github.com/junyi-deep/dsh-agent-bridge/blob/main/index.json)。在 DSH「插件 → 发现」添加 `https://github.com/junyi-deep/dsh-agent-bridge`，同时使用 Team 时保留两个索引。

如果 DSH 仍按旧 Git 来源匹配，等所有会话空闲后退出，备份当前 profile 和 dsh-acp 目录，再按[新仓说明](https://github.com/junyi-deep/dsh-agent-bridge/blob/main/docs/migration.md)把同一个包切换到新仓的完整固定提交。保留 `&path:/agent-bridge` 和原有 `sat-acp` 配置。无需先卸载、删除历史或再建会话。重启后检查原生会话续接和团队成员绑定。

## 仍在使用内置 ACP 的合并版

Team 继续使用 dsh-super-agent-team 和原存储域。Agent Bridge 单独安装，沿用 sat-acp 配置、自定义配置 ID、原生会话选择、接续记录和 dsh-acp 目录。已有会话的内核不能自动改成其他内核。

1. 等待运行中的对话、审批和任务结束，退出 DSH。备份对应 profile 目录和 dsh-acp 目录，包含数据库的 WAL 文件。备份仅保存在本机。
2. 无外部内核需求时可只升级 Team。要保留外部会话，请在同一次停机期间先更新 Team，再安装 Agent Bridge。独立上游适配器已经启用时，Bridge 让出内核注册权。
3. 检查 profile 的 cordis.patch.yml。仅将 id 为 sat-acp 的原条目名从 dsh-super-agent-team/acp 改成 dsh-agent-bridge/acp。保持原配置内容和所有自定义 ID 不变，不要把 dsh-acp-adapter 的设置直接覆盖到 sat-acp。若找不到既有配置但存在历史绑定，先恢复原配置再启动。
4. 启动后核对内核、旧会话、新会话默认值、指令和待办。缺失内核的成员应保持原身份。无法确认上次执行结果时请先核对，再决定是否重试。

如需回退，在宿主空闲时退出，恢复同一份 profile 及其对应数据库备份后重新启动。已开始新工作时先保全新数据，避免覆盖迁移后的变更。

## 使用离线迁移工具

先对目标 profile 做预检。在 [Bridge 源码仓库](https://github.com/junyi-deep/dsh-agent-bridge) 可运行 `node scripts/migrate-bridge.mjs <profile目录>`，已安装包可运行 `node <profile目录>/node_modules/dsh-agent-bridge/lib/migrate-bridge.mjs <profile目录>`。只有输出 `migration-needed` 时才需要在相同命令末尾加 `--apply`。工具在配置旁写入仅当前用户可读的备份，随后只替换旧模块名。输出 `unchanged` 代表未改动文件，不代表已经验证账号或历史会话。配置冲突时请先处理冲突，不要删掉配置重建。

新包不会代替用户确认挂起的工具申请。请在升级前处理完需要应答的请求，升级后遇到绑定不一致、结果未知或授权变更时，从原会话核对。不要仅凭会话同名重新绑定或补发。

## 分别更新或卸载

两包独立记录版本。在 DSH「插件 → 发现」分别刷新两个索引，只更新需要升级的卡片。请先结束当前对话、工具请求和编排任务。按宿主提示重启，检查另一包的版本和入口。

- 只保留 Agent Bridge 时，在「已安装」中卸载 Super Agent Team。原生会话仍可使用外部内核，团队派发、审批与任务面板停止工作。
- 只保留 Team 时，先让依赖外部内核的团队停止派发，再卸载 Agent Bridge。DSH 内核仍可用。原有外部会话需要重新安装 Bridge 并恢复相应的内核与配置后才能继续。
- 卸载插件不等于删除对话。需要保留历史时，请备份配置和数据库，不要删除 profile 或勾选清除数据。重装时使用原 profile，核对原生会话绑定后再发送消息。

卸载 Bridge 或从旧合并版只升级 Team 后，DSH 可能保留 `sat-acp` 配置并显示 `entry sat-acp not found`。在没有启用 ACP 的情况下，这条提示不影响 Team 和 DSH 原生会话。重装 Bridge 后若仍有提示，请检查配置中的模块名与内核 ID。
