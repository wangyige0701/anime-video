# 清理零引用导出与未使用的缓存清理变量

- 日期：2026-12-20
- 模块：shared
- 类型：重构
- 涉及模块：server、shared、web

## 背景

完整复查全仓代码时，按符号逐一执行仓库内引用检索，确认若干导出的函数、常量已无任何调用方，同时 `--noUnusedLocals --noUnusedParameters` 报出几处未使用变量。它们留在源码里会让后续维护者误以为仍在生效：例如 `UPLOAD_CHUNK_MAX_BYTES` 的注释描述“挡住用分片接口传整个文件”，实际限制早已由 `server/src/upload/chunks.ts` 按会话 `chunkSize` 实现，该常量本身无人读取。

## 目标与取舍

- 只删除仓库内确实零引用的**运行时导出**、函数与常量，并清掉随之无用的 import；共享类型/接口导出即使无外部引用也保留，它们是公共契约而非死代码。
- 前端删除无调用的 API 封装（`getEpisodes`、`updateSeriesImageOrder`），但对应服务端路由保留：后端接口仍是有效契约，测试与文档也在引用。
- `web/src/utils/uploadSessions.ts` 的 `clearPendingUploads()` 原本只标注“测试与调试用”且无引用，本轮补齐上传会话用例后已由测试实际使用，保留不删。
- 缓存清理逻辑保持清到底的语义：`Season.clearCache()` / `Series.clearCache()` 不再按每个季/集循环重复清空同一份子级全局缓存，改为清理前统一调用一次子级 `clearCache()`，并保留 `releaseAllMainSeasons` 对每个系列实例的逐一撤销。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/discovery/identity.ts` | 删除 `getLocalAddresses` 与 `node:os` 导入 | 仓库内零引用 |
| `server/src/downloader/index.ts` | 删除 `describeEngine` 与 `engineHostOf` 导入 | 仓库内零引用 |
| `server/src/downloads/place.ts` | 删除 `resetPlaceLock` | 仓库内零引用（测试实际未使用） |
| `server/src/upload/container.ts` | 删除 `CONTAINER_LABELS` | 拒绝文案改用 `CONTAINER_HINT`，该映射无引用 |
| `shared/server-route-config.ts` | 删除 `getMediaM3u8Url`、`getSubtitleM3u8Url`、`getImageM3u8Url` | 仓库内零引用；保留播放器使用的 `getMasterM3u8Url` 与 `getImageUrl` |
| `shared/upload-limits.ts` | 删除 `UPLOAD_CHUNK_MAX_BYTES` | 分片上限由会话 `chunkSize` 控制，无引用 |
| `web/src/api/episode.ts`、`web/src/api/series.ts` | 删除 `getEpisodes`、`updateSeriesImageOrder` | 前端无调用；服务端路由与契约保留 |
| `web/src/storage/index.ts` | 删除 `initializeStorage` | 应用未调用 |
| `server/data/common.ts` | 基类占位 `deleteCache(id)` 参数改名 `_id` | 消除未使用参数，签名不变 |
| `server/data/season.ts`、`server/data/series.ts` | 精简 `clearCache()` 中的冗余循环 | 去掉未使用循环变量与重复清子级缓存 |
| `web/src/router/guard/title.ts` | `beforeEach((to, from) => …)` 去掉未使用参数 `from` | 消除未使用参数，行为不变 |

## 行为变化与兼容性

运行行为、HTTP 接口、持久化数据与用户可见文案均不变。清理的是无调用方的导出与内部重复操作，不影响模块间契约。

## 验证

- `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck --noUnusedLocals --noUnusedParameters`：0 错误。
- `pnpm --filter web exec vue-tsc --noEmit -p tsconfig.app.json --skipLibCheck --noUnusedLocals --noUnusedParameters`：0 错误。
- `pnpm exec vitest run`：172 个测试文件、1646 项全部通过。
- `pnpm --filter server build`、`pnpm --filter web build` 通过。
- `node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check` 通过。

## 关联文档

- `AGENTS.md`「类型检查范围（强制）」
