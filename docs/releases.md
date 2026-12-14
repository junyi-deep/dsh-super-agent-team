# GitHub 版本发布与更新

用户安装和迁移见 [README](../README.md#从-github-安装和更新)。本项目使用 DSH 自定义插件索引，无需 npm 发布。GitHub Release 和 `.tgz` 可作为发布说明和离线分发渠道。

## DSH 如何判断更新

在 DSH 0.3.0-rc.1 中，「已安装」的刷新逻辑只对 `update === 'registry'` 的包查询注册表。「发现」从当前索引获取 Git 更新。默认仓库地址读取默认分支根目录的 `index.json`。

- `main` 存放源码和索引。版本标签用于查看源码。
- `dist` 存放可直接加载的 Host、Client、清单及配置。每次发布产生一个独立的 Git 提交。
- 索引将版本关联到 `dist` 的完整提交号和 `engines.dsh`。已安装来源也要固定到完整提交。包名、仓库和目录须匹配，目标版本须按 SemVer 严格递增并兼容宿主。覆盖同版本、只移动分支或只创建 Release 都不会产生更新。
- 若要使用「已安装」的注册表检查，需要在支持的注册表发布并通过包名安装。给同名 Git 安装发布 npm 包不会改变它的来源。

依据为 DSH 0.3.0-rc.1 的 [刷新逻辑](https://unpkg.com/@deepseek-ai/dsh-client-ui-plugin-manager@0.3.0-rc.1/src/client/manager-store.ts)、[Git 来源识别](https://unpkg.com/@deepseek-ai/dsh-plugin-manager@0.3.0-rc.1/src/install-spec.ts) 和 [发现页版本匹配](https://unpkg.com/@deepseek-ai/dsh-plugin-market@0.3.0-rc.1/src/index.ts)。

## 维护者发布步骤

在仓库根目录使用 Node.js 24.22.3 和 pnpm 12.6.0。先更新 `package.json` 的版本号、README 兼容表和变更记录。若升级 DSH，同步调整依赖、锁文件和 `engines.dsh`。使用干净的构建目录，避免把上版遗留的文件打入 `lib`。

1. 构建并导出运行文件。下列 Bash 命令通过独立的临时 Git 索引构造 `dist` 提交，不切换工作分支。确保 `origin` 指向本仓库，已同步远端主分支。

```bash
set -eu
git fetch origin refs/heads/dist:refs/remotes/origin/dist
pnpm install --frozen-lockfile
pnpm build
version=$(node -p "require('./package.json').version")
stage=$(mktemp -d)
node scripts/export-dist.mjs "$stage/runtime"
tree=$(
  export GIT_INDEX_FILE="$stage/index"
  git --work-tree="$stage/runtime" add --force --all -- .
  git write-tree
)
dist=$(git commit-tree "$tree" -p origin/dist -m "Build Super Agent Team v$version")
git diff --stat origin/dist "$dist"
```

2. 生成索引并验证。脚本从运行提交读取版本、提交时间和 DSH 要求，检查加载入口，拒绝将已发布版本改指其他提交。保留旧版本，以便旧宿主继续选择兼容提交。`pnpm check` 包含索引与清单一致性检查，因此先生成索引。

```bash
pnpm market:update "$dist"
pnpm check
git diff -- index.json
```

3. 核对 README 中的命令行示例，使用上一步打印的完整 Git 安装参数。提交源代码、清单、文档和索引。确认构建后没有修改运行代码，再将分支和标签一起推送，避免索引先指向不可达提交。

```bash
git add index.json package.json README.md
git diff --cached --stat
# 另行暂存本次发布的其他文件
git commit -m "Release v$version"
git tag "v$version"
git push --atomic origin HEAD:refs/heads/main "$dist:refs/heads/dist" "refs/tags/v$version"
```

4. 用安装了上一版固定提交的独立 profile，进入「发现」并刷新本仓库索引。核对更新前后的版本，确认更新后显示「已安装」，打开设置验证插件加载。发布说明中提供仓库索引地址及与宿主兼容的固定提交。
