# 两个插件的发布与更新

[安装本地候选包](../README.md#安装本地候选包) · [从 GitHub 安装已发布版本](../README.md#从-github-安装和更新) · [旧版迁移](migration.md)

自 Agent Bridge 0.1.0 和 Super Agent Team 0.12.0 起，两包使用同一份市场索引，独立维护版本和预编译提交。构建或安装本地候选包不会发布版本，也不会改变市场索引。

## 分发目标

| 选择参数 | 版本来源 | 预编译目录 | Git 分发位置 | 源码标签示例 |
| --- | --- | --- | --- | --- |
| `team` | [Team 清单](../plugins/team/package.json) | `dist/team` | 沿用 `dist` 分支根目录 | `v0.12.0` |
| `agent-bridge` | [Bridge 清单](../plugins/agent-bridge/package.json) | `dist/agent-bridge` | 独立分支 `dist-agent-bridge`，包位于 `agent-bridge/` 子目录 | `agent-bridge-v0.1.0` |

每次只选择一个插件，更新其清单、说明和变更记录。根目录 `package.json` 服务于开发，版本跟随已写入索引的 Team 版本。`market:update` 在加入 Team 新版本时同步根版本，发布 Bridge 不改变它。两包可以独立发版。共享实现发生变化时，分别检查两个构建产物是否需要发布。

首次拆分先发布 Bridge，再发布 Team。这样首个独立 Team 版本进入索引时，升级检查能找到提供 ACP 的包。发布顺序和用户迁移顺序不同。用户从合并版迁移时，在同一次停机中先升级 Team，再安装 Bridge，避免和旧内置适配器一起启动。

## DSH 如何判断更新

DSH 0.3.0-rc.1 的「发现」从默认分支根目录 [index.json](../index.json) 读取 Git 更新。「已安装」的刷新只对 `update === 'registry'` 的包查询注册表。无需发布 npm 包。GitHub Release 记录变更和预编译附件，安装源由索引决定。

- `main` 保留源码、两份插件清单和市场索引。源码标签用于审阅代码。
- 分发提交只包含对应包的运行文件、清单、补丁和说明。索引固定完整提交号及 `engines.dsh`。Team 用仓库根路径，Bridge 在固定提交之后还需要 `&path:/agent-bridge`。
- 升级时，包名、仓库和目录须匹配原安装来源，版本须按 SemVer 递增且与宿主兼容。保留历史版本和不可变提交。移动分支、覆盖同版文件或只创建 Release 不会产生更新。

相关宿主实现见 [刷新逻辑](https://unpkg.com/@deepseek-ai/dsh-client-ui-plugin-manager@0.3.0-rc.1/src/client/manager-store.ts)、[Git 来源识别](https://unpkg.com/@deepseek-ai/dsh-plugin-manager@0.3.0-rc.1/src/install-spec.ts) 和 [发现页版本匹配](https://unpkg.com/@deepseek-ai/dsh-plugin-market@0.3.0-rc.1/src/index.ts)。

## 1. 构建并验证候选包

在仓库根目录使用 Node.js 24.22.3 和 pnpm 12.6.0。以下 Bash 片段按顺序在同一终端执行。先确认 `origin` 是目标仓库，源码已同步，发布工作树只含本次变更。选择 `team` 或 `agent-bridge`。

```bash
set -eu
id=team
case "$id" in
  team) branch=dist; prefix=v ;;
  agent-bridge) branch=dist-agent-bridge; prefix=agent-bridge-v ;;
  *) exit 1 ;;
esac
git fetch origin --prune --tags
git merge-base --is-ancestor origin/main HEAD
version=$(node -p "require('./plugins/$id/package.json').version")
name=$(node -p "require('./plugins/$id/package.json').name")
tag="$prefix$version"
if git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  echo "Tag exists: $tag" >&2
  exit 1
fi
pnpm install --frozen-lockfile
pnpm check
pnpm pack:plugins "$id"
asset="dist/$name-$version.tgz"
tar -tzf "$asset"
```

仅调试某一包时可以用 `pnpm build:team`、`pnpm build:bridge`，之后运行 `pnpm pack:plugins team` 或 `pnpm pack:plugins agent-bridge`。不带参数的 `pnpm pack:plugins` 打包两个已构建目录并打印 SHA-256。请勿从仓库根直接执行 `npm pack` 作为安装包。

`pnpm check` 构建两包并运行类型检查、测试和入口校验。[本地分发测试](../scripts/check-release.mjs) 使用临时 Git 仓库演练独立导出和索引固定，不写入公开索引。用同一候选包在隔离的 DSH profile 核实单装、双装、重启和从旧合并版迁移。Team 单装应可使用 DSH 原生内核，Bridge 单装应能在原生会话中选择外部内核。旧外部会话须保留绑定。首次拆分需先准备好两个包及迁移说明，避免有外部会话的用户只升级 Team 后找不到内核。

## 2. 生成运行提交和索引

以下命令用临时 Git 索引生成预编译提交，不切换当前工作树。Team 继承原有分发历史。Bridge 首次发布可以创建独立根提交，后续沿同一分支追加。

```bash
stage=$(mktemp -d)
node scripts/export-dist.mjs "$stage/runtime" "$id"
tree=$(
  export GIT_INDEX_FILE="$stage/index"
  git --work-tree="$stage/runtime" add --force --all -- .
  git write-tree
)
if git rev-parse --verify --quiet "refs/remotes/origin/$branch" >/dev/null; then
  dist=$(git commit-tree "$tree" -p "origin/$branch" -m "Build $name $version")
elif [ "$id" = team ]; then
  echo "Missing Team distribution history" >&2
  exit 1
else
  dist=$(git commit-tree "$tree" -m "Build $name $version")
fi
git ls-tree -r --name-only "$dist"
pnpm market:update "$dist" "$id"
git diff -- index.json package.json
pnpm check
```

[索引脚本](../scripts/update-market.mjs) 检查所选清单、入口和补丁，拒绝将已发布版本改指其他提交。核对它打印的完整安装参数，特别是 Bridge 子目录和引号。确认另一包的版本和提交未改变。若检查期间修改了运行代码，重新构建并重新生成本次尚未发布的索引条目。不要改写已发布记录。

## 3. 推送、升级验收和 Release

逐项暂存已核对的源码、说明、所选清单和索引。Team 发版还需暂存同步后的根版本。不要提交本机 profile、凭据、调试记录或临时打包目录。执行前再确认远端标签与分发历史没有变化。

```bash
git add index.json "plugins/$id/package.json"
if [ "$id" = team ]; then git add package.json; fi
git diff --cached --check
git diff --cached --stat
git commit -m "Release $name $version"
git tag "$tag"
git push --atomic origin HEAD:refs/heads/main "$dist:refs/heads/$branch" "refs/tags/$tag"
node scripts/check-market-upgrade.mjs
```

最后一条检查按市场固定提交分别安装、升级和卸载两个插件，检查保留包的版本与安装来源。某个插件只有一个已发布版本时，使用首版做安装、卸载与重装验证。另用真实 DSH「发现」页面刷新索引、执行升级并核对两包入口。检查 Windows CI 是否针对相同候选内容，区分已发布版检查和本地候选包测试。

验收通过后，用源码标签创建 GitHub Release 并附上相同的安装包。预发布版本标记为 prerelease。说明中写明适用的 DSH 版本、安装入口、迁移步骤、实际测试范围和未验证项。

```bash
flags=(--verify-tag --generate-notes)
case "$version" in *-*) flags+=(--prerelease) ;; esac
gh release create "$tag" "$asset" --title "$name $version" "${flags[@]}"
gh release view "$tag" --json url,tagName,isPrerelease,assets
```

最后核对 Release 附件、分发提交清单、公开市场索引的包名和版本一致。Team 与 Bridge 分开检查，禁止用一包的源码标签代替另一包的固定分发提交。
