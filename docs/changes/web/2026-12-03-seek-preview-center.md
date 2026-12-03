# 移动端进度预览搬到屏幕中间

- 日期：2026-12-03
- 模块：web
- 类型：优化
- 涉及模块：web（播放器进度预览、手势提示）

## 背景

1. 触屏上拖滑块时，预览图和时码挂在滑块正上方的 `el-tooltip` 里：手指正压着轨道，浮层挡住的恰好是要看的位置；
   而且触屏等不到 hover，tooltip 只能靠拖拽状态强行撑开。
2. 预览图经常「一直转圈不加载」。真实原因不是取图失败，而是 `useTimelinePreview` 的状态机：
   请求回来时若最新时间已经滑出这一格（拖动时几乎必然如此），旧代码既不排队新请求、也不清 `previewLoading`，
   加载态就永久留在 true；再叠加 tooltip 的「无图 → 显示 loading 图标」兜底，失败也长得像加载中。
3. 居中已经有一块「目标时间 + 相对位移」的 `.seek-tip`，但只在触屏遮罩横滑时出现，和滑块的预览是两套东西。

## 目标与取舍

一个入口、一块浮层、一条规则：

- **入口统一**：遮罩横滑和触屏拖滑块都只写 `playerStore.seekPreviewTime`，`VideoSeekPreview.vue` 订阅这一份状态统一渲染。
- **位置**：屏幕正中，`min(38vw, 11rem)` 的 16:9 预览框 + 时码；不再渲染滑块 tooltip（触屏下 `tooltipVisible` 恒为 false）。
- **小屏不预览**：只在非窄屏挂载。竖屏小窗口只有两百多像素高，浮层一盖就没画面了。挂载条件不按 `isTouch` 判——
  遮罩手势只认触摸事件，带触屏的笔记本（`hover` 可用）用手指拖动同样会写 `seekPreviewTime`，按 `isTouch` 判会把这些设备漏掉。
- **停手才取图**：目标时间连续变化时不停重置 450ms 计时器，手停住才发一次 `getPreviewImage()`。
- **显隐**：手指按着（`seekPreviewTime` 非空）就一直显示；松手 700ms 后淡出；播放恢复且不在拖动中立刻收起。
- 淡出期间保留最后一帧图：`hide()` 里不要 `reset()`，否则图先消失、盒子再淡出，看起来像闪一下；残留的图在下一次显示时清掉。
- **不放 loading 图标**：先只显示时码，图到了再换上来。这样「没取到图」不会被误读成「一直在加载」。

桌面保持原样：tooltip 挂在时间轴上方，hover 250ms / 拖动 400ms 取图；`seek-tip` 那套已删除（它本来就是触屏专用）。

## 涉及文件

| 文件                                            | 改动                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| `web/src/video/components/VideoSeekPreview.vue` | 新增：中间浮层（时码 + 预览框、450ms 停手取图、700ms 淡出、播放即收） |
| `web/src/video/components/VideoCore.vue`        | 挂载浮层；删除 `.seek-tip` 模板/样式与两个 computed                   |
| `web/src/video/components/VideoTimeline.vue`    | 触屏写/清 `seekPreviewTime`；触屏禁用 tooltip 与自身预览请求          |
| `web/src/video/hooks/useTimelinePreview.ts`     | 请求落地后无排队请求即清加载态；失败时预览区留空而不是转圈            |
| `web/AGENTS.md`                                 | 预览链路、显隐规则、加载态约束                                        |

## 行为变化与兼容性

- 触屏（横屏全屏 / 平板）：拖滑块或横滑画面 → 画面正中出「时码 + 预览图」，松手 0.7s 后消失，恢复播放立即消失。
- 竖屏小窗口：完全不显示预览与中间时码，只有进度条跟随手指。
- 桌面：hover 与拖动仍然在滑块上方显示预览图 + 时码；失败时预览区留空。
- `seek()` 的提交时机、`seekPreviewTime` 只写不提交的约定都没有变——拖动过程中依旧不会让服务端逐帧转封装。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`pnpm exec vitest run`（83 文件 / 770 用例）通过。
- Edge + playwright-core 模拟触屏 812×375 全屏：按住滑块 → 浮层出现并显示 `03:03` 与预览图（blob URL）；
  松手 +300ms 仍在、+1200ms 已消失；`video.play()` 后浮层计数 0。
- 模拟触屏 393×851：拖滑块与横滑画面都不再渲染浮层（`narrowViewport` 为 true）。
- 桌面 1440×810：hover 1500ms 后 tooltip 内有 `img`（blob），拖动中 `loading: false`；页面上没有 `.seek-preview`。

## 关联文档

- `web/AGENTS.md`：`VideoCore` / `VideoTimeline` 条目、「播放器预览图实现」一节
