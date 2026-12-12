# 图片清理完成后的清单回填：统计一起扣减，按「系列 + 文件名」定位

- 日期：2026-12-12
- 模块：web
- 类型：修复
- 涉及模块：web / server

## 背景

清理任务结束后，界面只把已删项从 `items` 里过滤掉，`total` 与 `unusedBytes` 原地不动。表现成：

- 全部删完时摘要写「共 20 张图片，**全部都有引用**」——磁盘上只剩 10 张，删掉的 10 张也不是「有引用」；
- 「可释放」体积仍显示删除前的大小，像是没释放。

同时任务的 `deleted` 只回文件名。不同系列完全可以各有 `.img/cover.jpg`，前端按名字过滤会把另一个系列的同名列也摘掉，`total` 还会多减。

## 目标与取舍

统计口径以「磁盘事实」为准：

- `items` 只去掉**确实被删的那个系列的那个文件**；
- `total` 减去实际删掉的数量；
- `unusedBytes` 按剩余的非 `protected` 项重算（`protected` 本来就不计入）。

匹配键选「`seriesId` + `name`」，不选「文件名 + 大小」或只按文件名：前者仍可能碰撞，后者已经证明会摘错行。任务结构因此从 `deleted: string[]` 改为 `Array<{ seriesId, name }>`，接口只有设置页一个消费方，不需要兼容层。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/library/image-prune.ts` | `JobStore.deleted` 改为带 `seriesId` 的对象，落盘成功时写入 | 同名文件跨系列时保留身份 |
| `types/videos.d.ts` | `ImagePruneJob.deleted` 同步类型与注释 | 接口契约 |
| `web/src/utils/imagePrune.ts` | 新增 `applyPruneResult()`：按系列分组摘行、扣 `total`、重算 `unusedBytes` | 统计规则收在纯函数里，可测 |
| `web/src/components/setting/ImageCleanupCard.vue` | 任务完成后调用 `applyPruneResult()`；空清单按「全部有引用」与「已清理完」分别措辞；进度查询失败清掉任务快照；清理中禁用扫描 | 避免错误结论与永久「正在删除…」 |
| `test/web/image-prune.test.ts` | 4 例：全删、部分删、跨系列同名、重复/失效项 | 锁住三处数字联动 |

## 实现要点

- `applyPruneResult()` 先按 `seriesId` 建 `Set<name>`，再逐项匹配；`removed.size` 只统计真正从清单里摘掉的项，过期或重复的 `deleted` 条目不会把 `total` 减成负数。
- 空清单的摘要区分两种：`referenced >= total` 才是「全部都有引用」；否则是「没有待清理的」——删除动作之后后者才是真话。
- 轮询失败（任务过期 404、网络断开）不再让进度条停在 `running`：清空 `job`，提示重新扫描拿真实结果；服务器侧可能已经删完，不能假装还在跑。
- `total` 用 `Math.max(0, …)` 兜底：接口异常时也不显示负数。

## 行为变化与兼容性

- `GET /data/images/unused/prune/:jobId` 的 `deleted` 由字符串数组变成对象数组。只有本仓库前端消费，已同步 `types/videos.d.ts`；旧任务只存在内存，服务重启即消失，没有历史数据兼容问题。
- 清理中的「扫描」按钮禁用：此前重新扫描会清空 `job`，进度条直接消失但轮询还在写回。

## 验证

- `pnpm exec vitest run test/web/image-prune.test.ts test/web/image-compress.test.ts test/web/image-settings.test.ts test/server/image-prune.test.ts test/server/local-only.test.ts`：45 例通过（新增 4 例）。
- `pnpm --filter web type-check`、`pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`check-undefined`、`check-vue-tags` 通过。
- 未在浏览器里重放「跨系列同名文件」的真实删除：用单测覆盖了回填逻辑；服务端按系列分组执行删除的路径未改。

## 关联文档

- `docs/modules/server/image-prune.md`「接口」「界面」
- `web/AGENTS.md`「图片渲染」不涉及本修复
