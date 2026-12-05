# 播放器标题区标注特别篇

## 现象

特别篇与正片常常共用同一套编号（「第 1 集」可能是正片第 1 集，也可能是 SP1），播放器的标题遮罩只显示系列 / 季 / 集标题，看不出当前放的是哪一类。

## 改法

- `web/src/@types/video.d.ts`：`VideoPlayData` 增加 `episodeKind`；
- `web/src/player/playlist.ts`：播放列表条目带 `episodeKind`，由 `createPlaylist()` 从 `episode.kind` 映射（播放器内选集、上一集/下一集、连播都读这份列表，切集时标记不会丢）；
- `web/src/player/state/session.ts`：会话保存 `episodeKind`，`applyPlayData()` 写入、`reset()` 归位 `main`；`stores/player.ts` 对外暴露；
- `web/src/views/[seriesId]/[name].vue` 与 `web/src/player/commands.ts`：打开播放器与切集时把类型一起传下去；
- `web/src/video/components/VideoTitle.vue`：集标题后追加「特别篇」胶囊。

标题遮罩是 PC 与移动端全屏共用的同一个 `VideoTitle`（`VideoCore` 只在竖屏小窗不渲染），所以一处改动两端都生效。

胶囊用半透明主题色 + 亮描边：遮罩底色是随画面变化的暗渐变，纯描边在亮画面上会看不清；字号压到 11px，只补一个词，不抢标题本身。

## 验证

- Edge + playwright-core：详情页把第一集标为特别篇 → 播放 → `.video-title .kind-tag` 文本为「特别篇」，`font-size 11px`，截图确认胶囊与「第1季 / 01」同行、位置正常；
- 正片集播放时 `kindTag` 为 `null`（不渲染）；
- `test/web/player-playlist.test.ts` 增加「集类型随条目带到播放器」用例。
