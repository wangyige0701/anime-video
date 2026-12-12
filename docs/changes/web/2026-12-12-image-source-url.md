# 图片只请求一次：不压缩的图也走 objectURL；去掉缓存淘汰与释放

按你的要求收口三件事：不压的图别再请求第二次、`merge-member` 保持原生 `<img>`、不做缓存淘汰与释放。

## 1. 不压缩的图也走 objectURL

以前「体积在阈值内 / 尺寸已经合适」时 `compressImageForDisplay()` 返回 `null`，`<img>` 就用原始 URL，于是同一张图要走两次请求：一次 `fetch` 量体积、一次 `<img>` 取图。

现在这两种情况返回**原图 Blob 包成的 objectURL**：

- `sourceUrls`：`src → objectURL` 的 Map，**同一个资源只建一次**。列表、详情、缩放后的重压都复用同一个 URL；
- 只有拿不到字节时（跨域无 CORS、404、`fetch` 抛错）才返回 `null`，回落到原始 URL，由 el-image 的错误态兜底；
- 结果类型从 `CompressedImage` 改为 `DisplayImage`（`url` / `bytes` / `originalBytes` / `compressed`），因为它可能不是「压缩结果」，只是原图的 URL。

实测首屏 15 次图片请求、**15 个不同文件、0 个重复**（改前每个不压的图都是 2 次）；列表 `img.currentSrc` 全部是 `blob:`，同一张封面在列表与详情是**同一个 blob URL**。

## 2. 去掉缓存淘汰与 `revokeObjectURL`

- 删除 `IMAGE_BUDGET.cacheSize` 与 `remember()` 里的 FIFO 淘汰分支，`URL.revokeObjectURL` 全项目不再出现。
- 理由（你的判断）：压缩图几十 KB、原图几百 KB，整个会话加起来几 MB；淘汰换来的是重新解码、重新请求，还可能打断正在显示的 `<img>`。
- 已把「不做淘汰、不做释放」写进 `docs/modules/web/image-render.md` 与 `web/AGENTS.md`，标注为决策而不是疏漏。
- 实测整轮浏览 `URL.revokeObjectURL` 调用数为 **0**（在页面里替换该 API 计数）。

## 3. `merge-member` 保持原生 `<img>`

那里加载的是网络资源，包一层压缩没有收益，维持现状：仍是 `<img class="member-cover">`，`currentSrc` 为 `http:`。本次不动。

## 4. 复用边界

- **不压缩的图**：按 `src` 全局共用一份 URL。
- **压缩过的图**：按 `src|目标宽度|阈值` 共用。默认 2.5x 下 457 与 550 都落到 560 档，所以列表与详情仍是同一份；把倍数调到 3x 时两者是 560 / 720 两档，会各生成一份（不同像素，无法共用）。

## 5. 验证

- Edge + `playwright-core`：首屏 15 请求 / 0 重复、慢滚 10 请求 / 0 重复、回到顶部 0 请求、窗口 1440→1420 0 请求；
- 慢滚 16 步可见区域 `blank = 0`，占位只在新区出现；
- 列表点进详情：未压缩封面 `same blob URL`，压缩封面 `560x799` 同样共用；
- 详情点开预览：viewer 的 `naturalWidth = 1366`（原图），显示层是 `560x799` 的 blob；
- `vue-tsc`、`pnpm --filter web build`、`check-vue-tags`、`check-undefined`、`image-compress` + `image-settings` 21 例全过，无 `pageerror`。
