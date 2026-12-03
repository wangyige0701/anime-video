# 播放器面板与预览的五处修复

- 日期：2026-12-03
- 模块：web
- 类型：修复
- 涉及模块：web（播放器控制栏、进度预览）

## 背景

前一轮改造引入或遗留下五个问题，逐个确认后修复。

## 1. PC 选集面板的折叠箭头巨大（回归）

弹层通过 `:append-to` 挂在控制器里的 `.tooltip-container`（全屏时只有播放器子树可见），
而控制栏的图标规则写成 `.video-controller-container :deep(.el-icon) { font-size: 1.5rem }` —— 顺着 DOM
把弹层里的 `el-collapse` 箭头一起命中，24px 还带 `scale(1.1)` 的 hover。

两处收口：

- `VideoController` 的图标规则收到 `.video-menus`（按钮行），弹层内容不再被波及；窄屏那条 1.25rem 同步挪过去。
- `EpisodeList` 里给箭头加一层父选择器（`.el-collapse-item__header .el-icon`），特异性高过容器规则，
  不依赖样式注入顺序。

实测箭头从 24px 回到 14px（与标题同字号），弹层恢复到标准折叠面板外观。

## 2. 预览图「移动即 loading、落地才换图」

桌面 tooltip 与移动端中间浮层统一为：**时间一变就进入加载态，请求回来才替换图片**。
之前把旧图留在原地（为了不闪），结果是「鼠标都在移动了，图还是上一张」，看不出正在取图。

同时保留上一轮修掉的副作用：请求落地后只要没有排队请求，加载态必须收掉（否则永远转圈）；
失败时预览区留空，不退回转圈图标。

中间浮层的 loading 图标给到 `3rem`（`48px`，帧宽 176px），太小像坏掉。

## 3. 竖屏居中播放图标过大

`6rem`（96px）的图标在 393×221 的小窗口里几乎顶满高度。窄屏改用 `3.5rem`（56px），
横屏全屏保持 96px。

## 4. 触屏操作面板后立刻消失

两处叠加：

- 隐藏延迟触屏放宽到 3.5s（桌面仍是 2s），由 `VideoCore` 通过 `controllerHideDelay` 传给
  `useVideoControllerActivity` 与 `triggerControllerActive/Inactive`。
- 触屏点按钮不会续命（没有 hover）。在 `touch` 分支用**捕获阶段**监听控制器的 `click` 重新拉起计时——
  控制栏按钮普遍带 `@click.stop`，冒泡阶段根本到不了容器。

实测：点一下音量图标后 2.5s 控制栏仍在（原来 2s 就没了）。

## 5. 移动端音量图标不该展开滑条

展开式滑条是为鼠标悬停设计的：手机上既等不到 hover，展开后的 100px 滑条也拖不准。
触屏只渲染图标，点击在「静音 / 恢复」之间切换；音量调整只走遮罩上下滑。
`VideoVolume.vue` 用 `useCoarsePointer()` 决定是否渲染滑条，并把宽度展开动画限制在
`:not(.is-touch)` 上（否则图标位置会随宽度变化漂移）。

## 6. 触屏进度条再细一档

`--progress-height: 3px` 时轨道 6px，用户仍觉得粗。收到 2px（展开后 4px 轨道）+ `--bar-height: 10px`
（滑块 5px），保持「滑块略粗于轨道」的常规比例。桌面 4px / 8px 不动。

## 涉及文件

| 文件                                            | 改动                                   |
| ----------------------------------------------- | -------------------------------------- |
| `web/src/video/components/EpisodeList.vue`      | 折叠箭头字号锁定在标题上               |
| `web/src/video/components/VideoController.vue`  | 图标规则收到 `.video-menus`            |
| `web/src/video/components/VideoTimeline.vue`    | 加载态优先于旧图；触屏轨道/滑块厚度    |
| `web/src/video/components/VideoSeekPreview.vue` | 加载态 + 3rem 图标                     |
| `web/src/video/components/VideoCore.vue`        | 竖屏播放图标 3.5rem；触屏面板延迟 3.5s |
| `web/src/video/components/VideoVolume.vue`      | 触屏只保留静音切换                     |
| `web/src/utils/useVideoControllerActivity.ts`   | 触屏捕获阶段点击续期                   |
| `web/src/player/state/ui.ts`                    | 隐藏延迟可按设备传入                   |
| `web/AGENTS.md`                                 | 上述规则                               |

## 行为变化与兼容性

- PC：折叠面板箭头恢复 14px；音量滑条、悬停展开、2s 隐藏、4px/8px 轨道全部保持原样。
- 移动端：进度条 4px、滑块 5px；播放图标 56px；音量图标只切静音；面板停留 3.5s 且点按钮会续期；
  预览「移动即 loading」。

## 验证

- `pnpm --filter web type-check`、`pnpm exec vitest run`（84 文件 / 773 用例）通过。
- Edge + playwright-core：PC 选集箭头 14px、弹层外观正常；桌面图标 96px、音量悬停宽度 142px、
  滑条 opacity 1；触屏竖屏图标 56px、`.track .line` 2px；触屏音量容器无 `__bg`/滑条、点击后
  `is-muted` 生效；点按钮 2.5s 后 `is-controller-active` 仍为 true；预览在移动中 `loading: 1 / img: 0`，
  停下 `loading: 0 / img: 1`。

## 关联文档

- `web/AGENTS.md`：控制栏、时间轴、预览图三节
