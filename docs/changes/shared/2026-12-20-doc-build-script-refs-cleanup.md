# 清理历史文档中已删除的前端构建脚本引用

- 日期：2026-12-20
- 模块：shared
- 类型：文档
- 涉及模块：web、server、android

## 背景

移除前端旧构建脚本后，模块文档已改为 `pnpm --filter web build`，但 `docs/changes/` 下仍有 20 余篇历史记录在「验证」段落引用旧脚本命令（`pnpm --filter web build-only`、`web build-only` 以及简写形式），按文档复制命令会直接失败；同时 `2026-12-20-web-build-sequential` 描述的串行构建方案已被同日后续约定取代，需要标注。

## 目标与取舍

- 将所有历史文档中的验证命令统一替换为现行 `pnpm --filter web build` / `web build` / `build`，保留原有验证结论与验收内容不变。
- `2026-12-20-web-build-sequential` 按「体例不改历史结论」保留原记录，正文用「独立构建脚本」指代已移除的脚本，并在文末追加 `## 后续修正（2026-12-20）` 指向 `2026-12-20-web-build-direct`。
- `2026-12-20-web-build-direct` 同步改为用「独立构建脚本」描述被移除项，避免仓库内再出现失效脚本名。
- 不修改 `docs/changes/README.md` 约定的历史取舍；本轮只修正失效命令与补充前后关系。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `docs/changes/{android,server,web}/*.md`（20 篇既有记录） | 旧构建脚本命令统一替换为 `build` 对应命令 | 消除失效文档引用 |
| `docs/changes/web/2026-12-20-web-build-sequential.md` | 正文改用「独立构建脚本」表述并追加后续修正 | 说明串行方案已被取代 |
| `docs/changes/web/2026-12-20-web-build-direct.md` | 移除对已删除脚本名的直接引用，改述为独立构建脚本 | 与最终脚本状态一致 |
| `docs/changes/INDEX.md` | 新增本记录索引行 | 索引入口同步 |

## 行为变化与兼容性

仅文档修改，代码、脚本与运行行为无变化。历史验证记录中的命令现在均可直接按当前 `web/package.json` 执行。

## 验证

- `git grep` 检索旧构建脚本名：无匹配（仓库跟踪文件不再引用已删除脚本）。
- 全工作区文本检索（排除 `node_modules` / 构建产物）：无匹配（忽略目录中的历史会话记忆除外）。
- `git diff --check`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。

## 关联文档

- `web/AGENTS.md`「验证要求」
- `docs/changes/web/2026-12-20-web-build-direct.md`
- `docs/changes/web/2026-12-20-web-build-sequential.md`
