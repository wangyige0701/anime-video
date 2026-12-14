# 剧集排序统一按 sort

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

季面板的顺序有两套口径：

- 排序：`buildSeasonRows()` 在有占位时按 `episodeNumber ?? parseEpisodeNumber(文件名)` 混排；
- 标签：`episodeNumber ?? sort`。

`sort` 是位置（连续 1..N，新集恒为 `max+1`），集号是显示值，两者在没有占位时恰好一致，
一旦有占位、且某集没有 `episodeNumber`，就会出现「标签是第 N 集、实际排在第 M 位」：

- 补第 5 集时，占位落位只生成 `第 05 集 ….mp4` 文件名，不写 `episodeNumber`，新集
  `sort` 取末尾；排序按解析出的 5 排到第 5 位，标签却按 `sort` 显示成「第 4 集」，
  与占位「第 4 集」重号；
- 点这行编辑集数，输入框初值同样是 `sort`，直接回车会把错号写进库。

## 改动

`utils/seasonTimeline.ts`：

- 顺序只有一个依据：真实集按 `sort` 升序，占位（没有 `sort`）用它的集号当位置插入；
  同位置时文件在前（文件是事实，占位只是预期）；
- 删除 `parseEpisodeNumber(fileNameOf(...))` 参与排序的逻辑，以及「没有占位时原样返回」
  的分支——`episodes` 本来就按 `sort` 从服务端返回，显式再排一次是让口径只有一处；
- 移除 `parseEpisodeNumber` 与 `isUndefined` 的 import；`fileNameOf` 保留（上传/换源的默认名
  与候选匹配要用）。

不动的部分：

- 标签仍是 `episodeNumber ?? sort`，只影响显示；
- 服务端 `updateEpisodeNumbers()` 在写集号时把集插到对应位置并重编号 `sort`，这是
  「写集号」这个动作本身的语义，不是排序口径；
- 同步 Bangumi 时 `rewriteEpisodeOrder()` 按官方顺序整体重写 `sort`，并把
  `officialSort` 写成 `episodeNumber`，因此同步后位置与集号一致——这正是「同步时会自动排好序」
  的实现，不需要在展示层再猜。

## 验证

- `test/web/season-timeline.test.ts` 重写：无占位时按 `sort` 排序（不看传入顺序）；
  有占位时按位置混排；集号与文件名都不影响位置；同位置文件在前；占位按集号插入。
- 真实页面（`127.0.0.1:3021`，Edge）：季面板 10 行按 `sort` 1..10 排列，
  标签 1..10 与位置一致，无 console / page error。
- `pnpm --filter web type-check`、`check-undefined`、`check-vue-tags` 通过。

## 未覆盖

- 本地库当前没有任何带占位的季，占位混排只在单测覆盖，未做真实数据的端到端验证。
