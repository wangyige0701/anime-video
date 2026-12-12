# 同一张图只有一份 blob：目标宽度改为「海报基准宽 × 倍数」

## 问题

你看到的两个 blob 不是「列表用系列图、详情用季图」。核对过 97 个主系列：列表封面（`getMergeCovers().cover`）
与详情首图（`orderDisplayImages()[0]`）**0 处不一致**——顺序用的是同一套函数，路径也是同一个文件。
真正的重复在目标尺寸：原来按「容器实测宽 × 倍数」算，列表卡片 183px 与详情海报 220px 在 3x 下是 549 / 660，
向上取档后变成 560 / 720，同一张原图被编码两次、留下两份 blob。默认 2.5x 时两者恰好都落 560，所以平时看不到。

## 改法

- `displayTargetWidth(pixelRatio)` = `220 × 倍数`（夹在 240–2048），**与容器无关**，成为全站唯一来源。
- 删除 `IMAGE_BUDGET.widthSteps` 与 `bucketImageWidth()`：目标只由设置决定，在同一档设置下本来就是唯一值，
  再套一层阶梯只会把 550 抬到 560（多像素、多体积，换不来一致性）。
- `planImageCompression()` 的入参由 `displayWidth + pixelRatio` 改为 `targetWidth`，判定逻辑不变。
- 缓存键 `src|阈值|倍数`：同一张原图在同一档设置下只有一条记录，列表、详情、来回切换都命中它。
- `useAppImage` 不再测容器宽度，删掉 `ResizeObserver` 与 resize 防抖——容器缩放只影响 CSS 显示。

实测（1366×1948 / 432KB 的海报）：2.5x → 550×784 / 91KB；3x → 660×941 / 118KB；4x → 880×1255 / 179KB。
3x 下列表与详情现在是**同一个 blob**，来回两轮 `currentSrc` 不变、`__obj` 里同一 `src` 只有一条记录。

## 设置改完什么时候生效

原来首页是 `keep-alive` 的，改完设置回到列表**不会重压**，要刷新才行——这是个真口子。

- `stores/imageSettings.ts` 增加 `revision`；`setMinBytes` / `setPixelRatio` 真的改了就 +1 并清空展示缓存
  （只清引用、不 `revokeObjectURL`）。
- `useAppImage` 监听 `revision`：图片在屏幕上就立刻重压；不在（正在设置页调滑块）就记 `stale`，
  由 `onActivated` 在回到页面时重压。设置页本身没有图片，所以不会出现「拖滑块时画面跳动」。
- 实测：首页 560 → 设置里调 3x → SPA 返回首页 400ms 内变成 720，无刷新、无占位闪烁、无 `pageerror`。

## 清理

- 删掉 `DisplayImage.width`（升级逻辑取消后没人读）、`onActivated` 里的「同步缓存地址」分支、
  `useAppImage` 的 `ResizeObserver` / `resizeTimer` / `scheduleResize`。
- 文档里的 `widthSteps`、560/720 等旧数字同步改写。

## 验证

- `image-compress` 11 例（新增「目标与容器无关」「不做档位对齐」两组）、`image-settings` 9 例；
- `vue-tsc`、`check-vue-tags`、`check-undefined`、`web build` 通过；
- Edge 实测：2.5x / 3x / 4x 下列表 ↔ 详情同一个 blob；设置改动回页即生效；无 `pageerror`。
