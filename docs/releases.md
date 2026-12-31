# Super Agent Team 发布与更新

[安装本地候选包](../README.md#安装本地候选包) · [市场安装](../README.md#从-github-安装和更新) · [旧版迁移](migration.md)

此仓库只发布 `dsh-super-agent-team`。开发源码在 `main`，安装包在 `dist` 分支根目录。市场从 [index.json](../index.json) 匹配宿主版本和完整 Git 提交。发布标签或移动分支不会更改已有用户的安装来源。

[Agent Bridge](https://github.com/junyi-deep/dsh-agent-bridge) 使用独立仓库、构建流程和索引。保留本仓库中 0.2.0 及更早版本的原提交、`dist-agent-bridge` 分支和 `&path:/agent-bridge` 安装路径。[索引检查](../scripts/market.mjs)会阻止这些历史记录被替换。

## 1. 验证候选包

更新 [Team 清单](../plugins/team/package.json) 与使用说明。版本必须高于最新市场版本。根清单的版本由 `market:update` 同步。确认工作树和远程仓库后，在同一 Bash 终端内执行。

```bash
set -eu
git fetch origin --prune --tags
git merge-base --is-ancestor origin/main HEAD
git rev-parse --verify origin/dist
version=$(node -p "require('./plugins/team/package.json').version")
name=dsh-super-agent-team
tag="v$version"
if git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  echo "Tag exists: $tag" >&2
  exit 1
fi
pnpm install --frozen-lockfile
pnpm check
pnpm pack:plugins
asset="dist/$name-$version.tgz"
tar -tzf "$asset"
```

保留脚本打印的 SHA-256。用同一个包在临时 DSH profile 验证单装、升级和卸载。双装测试从新仓库的公开索引选择 Bridge，验证配置导航、重启和单独卸载。Windows 和 macOS 分开记录实际测试的候选提交。

## 2. 固定预编译提交

以下操作使用独立 Git 索引，继承已有 `dist` 历史，不切换工作树。分发树只应包含运行清单、代码、图标、补丁、许可和用户指南。

```bash
stage=$(mktemp -d)
node scripts/export-dist.mjs "$stage/runtime"
tree=$(
  export GIT_INDEX_FILE="$stage/index"
  git --work-tree="$stage/runtime" add --force --all -- .
  git write-tree
)
dist=$(git commit-tree "$tree" -p origin/dist -m "Build $name $version")
git ls-tree -r --name-only "$dist"
pnpm market:update "$dist"
git diff -- index.json package.json
pnpm check
```

检查新条目的版本、宿主范围、完整安装参数，以及原版本不变。若运行文件有调整，请重新构建，只替换尚未发布的条目。不要把已有版本改指新提交。

## 3. 推送和验收

逐项暂存已核对的源码和说明。排除本机 profile、凭据、调试记录和临时目录。再次确认远端分发历史和标签未被其他发布占用。

```bash
git add index.json plugins/team/package.json package.json
git diff --cached --check
git diff --cached --stat
git commit -m "Release $name $version"
git tag "$tag"
git push --atomic origin HEAD:refs/heads/main "$dist:refs/heads/dist" "refs/tags/$tag"
pnpm test:market
```

最后的命令按最近两个市场提交检查 Team 安装、升级、卸载和重装。再从 DSH「发现」页刷新索引完成升级，核对版本与会话状态。确认 Windows CI 验证了相同提交。

## 4. GitHub Release

用源码标签创建 Release，附上通过验收的同一个安装包。说明适用的 DSH 版本、迁移步骤、实际测试范围和未验证项。

```bash
flags=(--verify-tag --generate-notes)
case "$version" in *-*) flags+=(--prerelease) ;; esac
gh release create "$tag" "$asset" --title "$name $version" "${flags[@]}"
gh release view "$tag" --json url,tagName,isPrerelease,assets
```

核对下载附件的 SHA-256、分发清单和公开市场索引中的包名及版本。
