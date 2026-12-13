# 同步并编辑独立集数数字

- 日期：2026-12-13
- 模块：server
- 类型：功能
- 涉及模块：server、web、types

## 背景

Bangumi 剧集接口的 `sort` 可以是 18.5，现有实现只把它放在预览里核对；本地 `Episode.sort` 负责连续位置，无法保存小数。用户还需要在详情页手动修正集号。

## 目标与取舍

新增可选的 `episodeNumber`，保存独立集号，保留 `sort` 的 1..N 位置语义。旧数据缺失集号时用现有 `sort` 参与插入定位，不批量改写旧库。只有新数字导致重排时，才先固化未设置数字的旧集原显示值，避免插入后它们的展示集号跟着位置变化。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `types/videos.d.ts`、`server/data/episode.ts`、`server/data/season.ts`、`server/data/episode-number-order.ts` | 持久化集号、按数字插入并重编位置 | 区分集号与位置，保持旧排序可用 |
| `server/src/integrations/bangumi/sync.ts`、`server/src/schema/bangumi-sync.ts` | 预览和应用携带官方 `sort` | 小数集号进入同步写入链 |
| `server/controller/EpisodeController.ts`、`server/src/schema/episode-fields.ts` | 新增单集集号写入接口 | 支持手动编辑及清空 |
| `web/src/utils/bangumiSync.ts`、`web/src/components/detail/DetailSeason.vue`、`web/src/utils/seasonTimeline.ts` | 比对、提交、显示与空集混排使用独立集号 | 确保 18.5 插入并显示在正确位置 |
| `server/src/upload/replace.ts` | 换源时保留集号 | 文件名变化不丢已编辑集号 |

## 实现要点

Bangumi 的 `sort` 写入 `episodeNumber`，不用条目内重复且特别篇为 0 的 `ep`。预览与落库共用插入规则；未勾选的集保留原相对顺序。手动接口 `PUT /data/episode/:episodeId/number` 接受非负有限数字或 `null`，返回整季剧集 DTO，前端据此同步所有位置。清空后按当前位置 `sort` 显示。显式拖拽和同步的整体重排仍由原有 `sort` 机制负责。

## 行为变化与兼容性

旧库没有 `episodeNumber` 仍可直接读取。同步后小数集号可显示为“第 18.5 集”；存在空集占位时，优先用明确的集号混排。换源保留原集号。未执行数据迁移。

## 验证

- `pnpm exec oxfmt` 格式化本次修改的代码与测试。
- `pnpm --filter web type-check`、`pnpm exec tsc --noEmit --skipLibCheck -p server/tsconfig.json` 通过。
- 定向测试：8 个文件、154 个用例通过，覆盖小数插入、旧数据落库、接口参数、同步预览与占位混排。
- 跨端契约最终验证：`pnpm exec vitest run --maxWorkers=2` 在正常文件权限下 154 个文件、1484 个用例通过。受限环境的同一命令因临时文件 ACL 出现 `EPERM`，属环境权限问题。
- `node scripts/check-undefined.mjs`、`git diff --check` 通过。
- 未进行桌面端手工交互验证；未打包。

## 关联文档

- `server/AGENTS.md` 的“系列、季、集数据层”
- `web/AGENTS.md` 的“系列、季、集数据方案”
- `docs/modules/server/bangumi-sync.md`
- `docs/modules/web/detail-episode-sort.md`
