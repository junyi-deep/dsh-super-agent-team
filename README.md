# DSH Super Agent Team

在 DeepSeek Harness 原生会话中编排 DSH、Claude Code、Codex、OpenCode 和 Pi。侧栏负责切换会话，打开任一工作区主会话的 **编排** 视图即可分配任务、查看依赖和处理审批。

**v0.3.2 适配 DSH 0.3.0-rc.1**。插件使用 DSH 自带的 Agent 和 Session Controller。外部内核由单独安装的 [DSH ACP Adapter](https://github.com/zaimokuza-yoshiteru/dsh-acp-adapter) 负责连接、绑定、恢复和原生权限。安装本项目不会自动启用其他插件，也不会修改各内核的账户配置。

## 选择内核

- 新会话选定工作区后，在模式右侧选择内核。普通会话可在输入框工具栏切换。选择框列出 DSH 模型目录中的原生提供商与 ACP 内核，切换时采用目标提供商的首个模型，可再用原生模型菜单调整。
- 空白会话通过 ACP Adapter 切换时只更改当前会话。已绑定的会话跨内核时，按适配器提示选择新建空白会话或交接。子代理不显示此入口。
- 打开 **设置 → Super Agent Team**，选择新会话的默认内核和模型，点击「保存」。它与 DSH 原生模型选择器共用当前配置的默认值。切换原生模型也会更新该默认值。
- 「刷新状态」会请求 ACP Adapter 重新检查已配置的 Agent。版本优先显示握手结果，其次显示命令版本。未安装适配器时仍可使用 DSH 原生提供商。

## 使用编排

打开工作区主会话的「编排」，创建团队后在「成员」中选择已有会话或新建成员。展开「管理」可查阅绑定与指令、交接或暂停队列。在「任务」中指定执行者、前置依赖和验收方式。协作模式下批准当前计划后开始执行，人工验收可在「审批」中处理。

「关系」显示任务依赖和原生子代理。点击依赖节点展开任务，点击父会话或子代理名称进入原生对话。跨工作区成员默认只读，判断依据是团队所属工作区。「消息」默认仅留言，指定接收者才会唤醒对方。按 ⌘ / Ctrl + Enter 提交，Escape 退出编辑。界面跟随 DSH 主题和系统减弱动效偏好。选择菜单支持方向键、回车和 Escape，六项及以上可搜索。

## 选择版本

先核对宿主内置的 DSH 版本。若已安装 ACP Adapter，升级宿主时请在同一次 `plugin add` 中更新两个插件，以免旧依赖触发兼容性检查。无需使用 `allow-version`。

| DSH 核心 | Super Agent Team | ACP Adapter（可选） |
| --- | --- | --- |
| 0.3.0-rc.1 | [v0.3.2](https://github.com/junyi-deep/dsh-super-agent-team/releases/tag/v0.3.2) | 0.3.0-rc.1.5 |
| 0.2.3-alpha.4 | [v0.2.1](https://github.com/junyi-deep/dsh-super-agent-team/releases/tag/v0.2.1) | 0.2.3-alpha.4.5 |

旧版 Tauri 请固定使用 `github:junyi-deep/dsh-super-agent-team#f6dd4d963020796d126c87648d0e504ce9370124`，不要跟随 `dist` 分支。下文命令适用于 DSH 0.3.0-rc.1。

## 从 GitHub 安装和更新

**无需发布到 npm，也无需下载压缩包。** 在 DSH 0.3.0-rc.1 中，将仓库地址添加为插件索引源。DSH 会读取默认分支根目录的 [index.json](index.json)，安装与宿主兼容的已编译 Git 提交。

1. 打开「插件」，在「实验性插件」中启用「自定义插件索引」。
2. 进入「发现 → 添加索引源」。已有其他源时用索引菜单中的「管理索引源」。粘贴下方地址，**索引文件路径和 Git 引用均留空**，点击「添加」。
3. 选中该索引，在 Super Agent Team 卡片上点「安装」或「更新」。以后在**「发现」页的索引工具栏**点「刷新」，确认目标版本后更新。按宿主提示重启。

```text
https://github.com/junyi-deep/dsh-super-agent-team
```

「已安装 → 刷新」只检查从注册表安装的包。GitHub Release、源码标签和分支移动都不会触发该检查。上面的地址用于「添加索引源」，直接安装源码分支缺少编译产物。

### 旧安装迁移或命令行安装

已经通过本仓库的完整 Git 提交安装时，直接添加索引即可。若之前用 `#dist`、`.tgz` 或本地目录安装，先用以下命令将来源改为固定提交，再添加索引。仅在安装时给 `#dist` 加 `--save-exact` 仍会保留分支名。

以下命令适用于 DSH 0.3.0-rc.1，请将下方的占位符替换为[市场索引](https://github.com/junyi-deep/dsh-super-agent-team/blob/main/index.json)中 v0.3.2 对应的 source.commit。退出宿主，使用相同版本和 DSH_HOME 的 CLI。Web 用 `web`，官方 Desktop 首次启动并完全退出后用 `desktop`，已有 Tauri 配置用 `tauri`。

```sh
dsh plugin --profile web add 'github:junyi-deep/dsh-super-agent-team#<dist-commit>' --save-exact
```

重新启动宿主。若界面只显示「有新版本」，核对当前 profile 的 `package.json` 中插件依赖是否以本仓库的 40 位提交号结尾。没有 CLI 时，可备份配置后在插件页卸载旧副本，再从「发现」安装。

使用外部内核还需安装匹配的 ACP Adapter。若同时升级两个插件，请将适配器参数追加到同一条安装命令中。

```sh
dsh plugin --profile web add '@zaimokuza/dsh-acp-adapter@0.3.0-rc.1.5' --save-exact
```

[维护者发布步骤与更新机制](docs/releases.md) · [验证记录](docs/verification.md)

## Claude 子代理重复显示的可选修复

在 ACP Adapter 0.3.0-rc.1.5 中，有时原生子代理页面会把已流式显示的完整答复再显示一次。[补丁](examples/patches/claude-handback.patch) 仅处理带 Claude 标志的流式文本和完全相同的工具回传，不改历史会话。本插件不会自动改写适配器。

只在该版本遇到此问题时使用。备份对应 profile 的 pnpm 配置和锁文件，复制补丁到该 profile 的 `patches/`，将以下条目合并到 `pnpm-workspace.yaml`。已有 `patchedDependencies` 时只添加子项。

```yaml
patchedDependencies:
  '@zaimokuza/dsh-acp-adapter@0.3.0-rc.1.5': patches/claude-handback.patch
```

在该 profile 目录运行 `pnpm install --no-frozen-lockfile`，重启 Harness。升级适配器前先移除这一条补丁。可从本仓库源码目录运行 `node scripts/check-claude-handback.mjs /path/to/profile/node_modules/@zaimokuza/dsh-acp-adapter` 检查行为。

## Agent 配置

可通过适配器设置添加 Agent，或把 [示例](examples/cordis.patch.yml) 的 agents 条目合并到对应配置的 cordis.patch.yml。保留原有设置。只配置需要使用的内核。示例中的键决定侧栏图标。GUI 宿主找不到命令时可使用可执行文件的绝对路径。重启宿主后在新会话的模式右侧选择内核。

| 内核 | 示例键与启动命令 | 依赖 |
| --- | --- | --- |
| DSH | 选择已配置的原生提供商 | DSH 模型账户 |
| Claude Code | claude · `claude-agent-acp` | `@agentclientprotocol/claude-agent-acp` |
| Codex | codex · `codex-acp` | `@agentclientprotocol/codex-acp` |
| OpenCode | opencode · `opencode acp` | OpenCode CLI |
| Pi | pi · `pi-acp` | `pi-acp` 与可执行的 `pi` |

在各内核自己的客户端完成登录和项目授权。各自读取用户和项目资源。DSH 侧的 MCP、技能和命令支持取决于适配器与当前授权。插件没有额外的资源目录或密钥副本。安装了工具后可用 `pnpm probe` 检查握手。运行 `node scripts/probe.mjs --sessions` 会额外创建空会话并测试加载。

## 让前端与后端一起工作

1. 在前端工作区打开已有会话，选择 **编排 → 新建团队**。输入目标，指定主代理，保留默认的协作模式。
2. 进入 **成员 → 引用会话**，切换到后端工作区。其他目录的引用默认只读。需要执行任务时，明确授予「协作」。也可以用「新建成员」选择目录、内核和模型。角色指令随任务投递。
3. 先建「确认接口契约」，再建「前端接入」和「后端实现」，都依赖第一项。最后建「登录联调」，依赖前后端两项，设为人工验收。填写写入目录，例如 `src/auth`，声明重叠时自动串行。
4. 也可点「请主代理规划」。主代理返回有序的任务草稿，宿主检查成员及前置任务。协作模式需要用户批准。自主模式允许自动派发，启用后可能产生模型费用。
5. 在「关系」查看依赖和原生子代理，在「审批」跳转到原会话处理权限。点击任务名展开结果和重试选项。在「消息」选择仅留言、指定会话或全员。等待通知支持任一完成、全部完成、失败和超时。
6. 在后端工作区打开被引用的会话，会看到同一个团队及其创建工作区。原会话保留原目录。移除引用或解散团队不会删除原生历史。切换内核用「交接」，编辑摘录并确认后在新会话发送。

## 原生子代理

在父会话的「会话面板 → 子智能体」中查看记录。「编排 → 关系」也读取相同的原生目录。DSH 的可续聊子代理保留原生控制。Claude Code 的完成记录由 ACP Adapter 提供。Codex 与 OpenCode 的成功委派会按已核实的父子身份生成只读任务和结果。Pi 需要相应扩展才能原生派发，本版本未对任意第三方 Pi 扩展做子记录映射。五种内核都可以使用独立的工作区成员会话。

## 执行边界

- 只读、通信、协作、管理逐级授权。配置、跨目录加入和人类审批归宿主所有者。共享会话跨团队串行，仍保留同一段上下文。需要隔离时请创建不同会话。
- 手动模式由用户派发。协作模式按版本批准计划，批准后新增任务仍需批准。自主模式要求主代理，允许管理成员在本目录使用团队已授权的内核和模型创建执行者。
- 同一目录直接协作。声明路径用于协调排队，无法约束外部 CLI 或检测所有未声明写入。实际文件权限仍由 DSH 与各内核控制。
- 执行者交付、人工复核、指定成员评审、工具输出匹配均可用。自动检查仅匹配宿主已记录的成功命令输出。没有可信证据时交由人工复核。没有授权的工具调用不能通过正常结束回合变成成功。
- 全局与团队限制取更严格的一项。用量为可观测回合的输入和输出 token，包含可能重复的上下文。零表示不限。缺报、未结束回合和外部 CLI 消耗不能据此精确计费。
- 暂停保留队列。停止会取消本团队待执行工作，只有能确认归属的回合才尝试中断。重启后按派发标识核对日志，缺少证据时标为待核对。先查看会话和文件，再决定是否重试。宿主关闭期间没有额外后台进程。
- 「绑定与指令」展示 DSH ID、适配器返回的 ACP ID 与可用命令。外部 CLI 如何续聊取决于其协议，ACP ID 不保证等于 CLI ID。避免两个客户端同时写同一条会话。首版不批量导入或接管已有外部 CLI 历史。

## 开发与验证

`pnpm check` 执行严格类型检查、调度测试和客户端/宿主构建。`pnpm test:codex` 需要 PATH 中有 codex-acp，使用临时目录和回环地址的测试模型。详见 [测试记录与复现步骤](docs/verification.md) 和 [架构及工具协议](docs/architecture.md)。

项目使用 [MIT 许可](LICENSE)。图标与复用代码见 [NOTICE](NOTICE)。第三方内核及适配器由各自项目独立发布。
