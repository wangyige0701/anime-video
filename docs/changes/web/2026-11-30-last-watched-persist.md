# 修复最后观看标记消失与特别篇标签重叠

- 日期：2026-11-30
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

详情页的「最后观看」标记在播放后关闭弹窗就消失，且当该集是特别篇时，标记图标和常驻的「特别篇」标签叠在同一块区域。

## 原因

**标记消失**：`VideoPlayer` 卸载时调用 `playerStore.reset(true)`，`session.reset()` 把 `lastSeasonId`、`lastEpisodeId` 一起清空。详情页的计算值随即从实时记录回退到 `storedLastEpisodeId`——那是进入页面时读到的旧值，首次播放时为空的，于是标记消失。

最近观看是**记录**，不是当前会话身份，不应该跟着播放器销毁一起清掉。

**图标重叠**：`.last-episode` 用 `position: absolute; top/right: 0.2rem` 放在卡片右上角，而 `.kind`（特别篇标签）在集号行右侧且特别篇时常驻显示，两者位置重合。

## 改动

| 文件                                         | 改动                                                                | 原因                           |
| -------------------------------------------- | ------------------------------------------------------------------- | ------------------------------ |
| `web/src/player/session.ts`                  | `reset(true)` 保留 `lastSeasonId` / `lastEpisodeId`，退出详情仍清空 | 关闭播放器后详情页仍要标注     |
| `web/src/components/detail/DetailSeason.vue` | 标记移入集号行、跟在类型标签之后；去掉绝对定位，尺寸 1.5rem         | 与特别篇标签同行排列，不再重叠 |
| `web/test/player/store.test.ts`              | 新增 `reset(true)` 用例，保留退出详情的清空断言                     | 固定两种重置的边界             |
| `web/AGENTS.md`                              | 补充重置边界与标记位置约束                                          | 避免后续改回绝对定位或清空记录 |

## 实现要点

- `session.reset(true)`（VideoPlayer 卸载）只清媒体身份（series 保留、season/episode 的 ID 与标题、`videoPath`），`lastSeasonId` 与 `lastEpisodeId` 保留；`reset()`（退出详情）仍清空这两个记录，下次进入从存储恢复，避免跨系列串用实时值。
- 标记从卡片右上角移到 `.index` 行内，排在 `.kind` 之后。`.kind` 在正片态是 `opacity: 0` 但保留占位，所以图标位置稳定，不会随悬停跳动。
- 图标 `flex-shrink: 0`，标签挤压时不变形；尺寸定为 1.5rem：比集号文字明显、又不会压住第二行标题。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：60 个文件、568 条用例全部通过。
- `pnpm --filter web build` 通过。
- 手工验证（未启动本地服务）：
    1. 播放某集后关闭弹窗，该集仍有「最后观看」标记；
    2. 播放器内切集后关闭，标记停在最后一集；
    3. 特别篇集上标记与「特别篇」标签并排显示，不重叠；
    4. 退出详情再进入，标记位置与关闭前一致。

## 关联文档

- `web/AGENTS.md`「最后观看」标注与「控制器状态与重置」
