# 移动端进度与音量手势：滑块常驻、进度条跟手、音量按格走

## 现象

1. 点画面唤出工具栏后，进度条上看不到滑块；过 2 秒工具栏自己消失，拖动变成盲操。
2. 在画面上下滑调音量，只有松手后才走一格，滑多远都一样。
3. 在画面上左右滑，中央有个时间提示，但底部进度条一动不动，不知道会跳到哪。
4. 拖着进度条慢慢移动时，预览小图一直在重新取，服务端跟着不停转封装。

## 原因

- 滑块（24×12）只在 `.track:hover / .in-track / .dragging` 时显示，触屏永远等不到 hover；
- `useVideoControllerActivity` 只在命中 `[data-timeline-slider]`（那 24×12 的滑块）时才 `hold()`，按轨道不算，2 秒后照旧收起；
- 音量在 `touchend` 里按总位移判断一次：`if (Math.abs(distance) < 24) return; onVolumeStep(±1)`；
- 横向手势只更新 `seekPreview` 中央提示，没有写进进度条的位置；
- `useTimelinePreview` 的防抖固定 250ms，拖动慢一点就几乎每停一下取一张图。

## 改动

**进度条跟手**：`player/state/ui.ts` 增加 `seekPreviewTime`（`number | null`），`VideoTimeline` 的进度位置改为 `seekPreviewTime ?? currentTime`。手势拖动只写这个预览值，**不写 `currentTime`**——后者会让 `<video>` 逐帧 seek，服务端要为每帧生成分片。松手才 `seek()` 一次。

**滑块常驻**：`VideoTimeline` 用 `useCoarsePointer()` + `isControllerActive` 得出 `persistentBar`，给 `.track` 加 `bar-persistent`，规则复用现成的 `bar-active` mixin（鼠标端不动，仍由 hover 控制）。

**工具栏在拖动期间不收起**：`useVideoControllerActivity` 的 `hold()` 判定从「命中滑块」放宽到「命中整条时间轴」——滑块只有 24×12，手指按不准，而按下轨道后就该一直可见。另外横滑手势锁定方向时立即 `clearControllerActiveTimeout(true)`，松手后再 `triggerControllerActive()` 重新计时。

**音量按格走**：`video/gesture.ts` 新增 `GESTURE_VOLUME_STEP_DISTANCE = 32` 与 `resolveVolumeSteps(deltaY)`（累计格数）；`useVideoMaskGesture` 在 `touchmove` 里用「本次累计格数 − 上次累计格数」得到增量，一次 move 跨多格就一次走多格。抬手不再补一次，避免多走一格。

**预览图**：`useTimelinePreview` 的防抖改为按手势状态选延迟——悬停 250ms、拖动 400ms，且改成手写 `setTimeout`（`useDebounceFn` 的延迟固定，没法按状态切）。拖动中手停住 400ms 才取一张，移动过程中只更新时间文字。

## 验证（Edge，393×812 触摸屏模拟）

| 场景            | 结果                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| 横滑前          | 控制栏隐藏、滑块 `opacity: 0`、`currentTime 2.1`                                                               |
| 横滑中          | 控制栏出现、滑块可见（opacity 1、位置 14→182px）、中央「+10:50 / 10:52」、**`currentTime` 仍是 2.7**（没提交） |
| 松手后          | `currentTime 653.2`（真正跳转），控制栏仍在                                                                    |
| 按住时间轴 3.2s | 控制栏不消失                                                                                                   |

音量（每格 32px）：下滑 96px → 100%→97%，再下滑 64px → 95%，上滑 128px → 99%。

桌面回归：悬停时间轴滑块仍 `0 → 1 → 0`，没有 `bar-persistent`；鼠标横向拖遮罩 `currentTime` 4→4（只有触摸手势走 hook）。`vue-tsc` 与全量 83 文件 / 770 用例通过（新增 3 条 `resolveVolumeSteps` 用例）。
