# DSH Super Agent Team

通过 DSH 会话组织跨工作区的团队。只安装本插件即可使用 DSH 原生内核。需要 Claude Code、Codex、OpenCode 或 Pi 时，再安装 [DSH Agent Bridge](https://github.com/junyi-deep/dsh-agent-bridge)。

本版支持 DSH 0.4.0-rc.1 至 0.4.x。使用 DSH 0.3.x 时请选择 Team 0.12.1。

从侧栏打开「Agent 团队」，选择主控或从已有会话开始。可以只编队，也可以直接下发需求。在任务详情中查看交付、补充要求和处理验收。工作区和会话访问权限沿用 DSH 设置。

同时安装两个插件后，即使主控还没发过消息，也可以在团队设置中指定新成员的默认内核和账号。更改默认值只影响后续新建的成员，已有会话继续使用原来的绑定。

例如，发送 `编队并执行：只复用当前工作区标题为「接口联调」的已有 Codex 会话，核对上次结论`。指定的会话忙碌、重名或不可用时，团队会暂停派发。

从旧版升级时，请保留原配置和会话，在「发现」中单独添加 [Agent Bridge 索引源](https://github.com/junyi-deep/dsh-agent-bridge)。旧 Team 索引中的 Bridge 记录只用于安装历史版本。

[使用说明](docs/desk.md) · [迁移说明](docs/migration.md)
