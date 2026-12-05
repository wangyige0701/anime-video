# 编辑器排除构建目录，不再把 googletest 源码识别为仓库

- 日期：2026-12-06
- 模块：shared
- 类型：文档
- 涉及模块：hls

## 背景

`hls/build-test` 由 `npm test` 生成，其中 `_deps/googletest-src` 是 CMake `FetchContent` 浅克隆的 GoogleTest 源码。它自带 `.git`，IDE 会把它当成一个独立仓库列出来，但它只是构建缓存：整个 `build-test` 已被 `hls/.gitignore` 忽略，不进版本库，删除后会由下次 `npm test` 重新拉取。

## 改动

两份配置都要加：仓库根的 `.vscode/settings.json` 覆盖打开根目录的场景，`hls/.vscode/settings.json` 覆盖单独打开 `hls/` 的场景。根工作区虽然用 `files.exclude` 隐藏了 `hls`，但 Git 扩展的嵌套仓库扫描不受它影响，仍会发现 googletest 的 `.git`。

| 配置文件                    | 新增项                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.vscode/settings.json`     | `git.ignoredRepositories: ["hls/build-test/_deps/googletest-src"]`；`search.exclude` / `files.watcherExclude` 排除 `hls/build`、`hls/build-test` |
| `hls/.vscode/settings.json` | `git.ignoredRepositories: ["build-test/_deps/googletest-src"]`；同两个排除项，路径改为 `**/build`、`**/build-test`                               |

三项配置的作用：

- `git.ignoredRepositories`：让 Git 扩展忽略该目录，不再显示为仓库。
- `search.exclude`：搜索跳过构建产物与 gtest 源码。
- `files.watcherExclude`：文件监视跳过同两个目录，减少构建期间的 watcher 开销。

只影响编辑器行为，不改变 CMake 拉取方式、构建产物和测试入口。保留 `FetchContent` 克隆而不是改用 tarball：目录已被忽略，`git.ignoredRepositories` 已解决显示问题，没必要为此改构建配置。改完需要重载窗口（`Developer: Reload Window`）才生效。

## 验证

- 两份 `settings.json` 均通过 `node -e` 解析。
- `oxfmt` 格式化通过，`git diff --check` 无问题。
- 本次只改 IDE 配置，按「验证范围」不执行测试。
