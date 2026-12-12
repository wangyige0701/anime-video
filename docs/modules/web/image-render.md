# 图片渲染与展示图压缩

## 1. 职责边界

`components/common/AppImage.vue` 是列表与详情页共用的图片渲染件，替代直接使用 `el-image`：

- **负责**：按容器实测宽度把原图缩到「显示尺寸 × DPR」再交给浏览器显示；点击预览时给出原图；预览列表、贴合方式、错误/占位插槽与 `el-image` 一致。
- **不负责**：不改原图文件、不做服务端缩略图、不缓存到磁盘、不处理视频预览图（那是 `VideoPlayer` 的轨道）。

`utils/imageCompress.ts` 是压缩规则与实现的唯一入口：预算常量、是否压缩的判定、画布重编码都在这里；组件只负责「什么时候压」与「把结果写回 `src`」。

## 2. 状态与数据流

```text
props.src（原图地址）
   ├─ displaySrc 初值 = src            ← 先显示原图，不留空白
   └─ onMounted
        ├─ compress=false → 结束
        ├─ lazy=false    → 立即 upgrade()
        └─ lazy=true     → IntersectionObserver（rootMargin 200px）→ upgrade()

upgrade(src)
   ├─ host.clientWidth <= 0 → 返回，等 ResizeObserver 再调
   ├─ compressImageForDisplay(src, { displayWidth })
   │     ├─ fetch(src, credentials: include, cache: force-cache)
   │     ├─ blob.size <= 200KB → 返回 null（用原图）
   │     ├─ createImageBitmap(blob) → planImageCompression()
   │     ├─ createImageBitmap(blob, { resizeWidth, resizeQuality: 'high' })
   │     ├─ canvas → toBlob(webp, 0.85…) 逐档降质量到 500KB 以内
   │     └─ URL.createObjectURL(blob)
   ├─ 结果无效 / 已卸载 / src 已变 → 丢弃
   └─ displaySrc = objectURL            ← 只换显示层，预览列表仍是原图
```

- 预览：`preview` 为真时把 `previewList`（缺省为 `[src]`）原样交给 `el-image` 的 `preview-src-list`，**永远指向原图**，与 `displaySrc` 无关。
- 切换图片：`watch(src)` 立刻把 `displaySrc` 重置为新的原图，再重新压缩；旧结果按 `src !== options.src()` 丢弃。
- 失败：`fetch` 被 CORS 拒绝、解码失败、画布不可用都返回 `null`，界面保持原图，不报错也不阻塞。

## 3. 关键约束

预算常量在 `IMAGE_BUDGET`，改动等于改全站观感：

| 常量                          | 值         | 依据                                                             |
| ----------------------------- | ---------- | ---------------------------------------------------------------- |
| `skipBytes`                   | 200KB      | 内容图的通用体积上限；低于它重编码只会掉质量                     |
| `maxBytes`                    | 500KB      | 用户在意的上限（全宽大图的行业口径），超了继续降质量             |
| `maxDpr`                      | 2          | 3x 屏多出来的像素肉眼分辨不出，只白占体积                        |
| `maxSide`                     | 2048       | 防止超宽横幅把画布与内存撑爆                                     |
| `minWidth`                    | 240        | 目标过小会在高分屏上糊；列表 183px / 手机详情 116px 都从这里兜底 |
| `sizeTolerance`               | 1.25       | 原图比目标宽不到 25% 时不缩，避免为了十几 KB 掉尺寸              |
| `startQuality` / `minQuality` | 0.85 / 0.7 | WebP 0.85 与 JPEG 0.9 视觉相当；低于 0.7 宁可保留原图            |

其它约束：

- **目标尺寸只看显示尺寸**：图显示 183px 就没有必要留 1366px——缩放比越大，浏览器降采样越容易出锯齿，这正是「预览失真」的来源。因此压缩结果通常只有几十 KB，500KB 是上限而不是目标值。
- **体积超标但尺寸合适时走原尺寸重编码**（不缩小），只有真正超出 `sizeTolerance` 才改尺寸。
- **并发 3**（`concurrency`）：解码 + 编码都在主线程，一屏几十张同时跑会连成几十毫秒的长任务。
- **结果缓存按 `src|目标宽度`**：列表与详情页显示尺寸不同，各压一份；缓存上限 64 条，淘汰时 `revokeObjectURL`。缓存只在当前页面存活，刷新后重新压。
- **不要给 `displaySrc` 写 `<img>` 以外的用途**：objectURL 由模块缓存持有，组件卸载不 revoke（可能被其它实例复用）。
- 跨域图（Bangumi 远程封面）没有 CORS 头，`fetch` 必然失败并退回原图——`CreateEntryDrawer` 因此仍用 `el-image`，不要改成 `AppImage` 再期待它压缩。

## 4. 扩展点与已知限制

- 新页面要用统一的图片显示，直接用 `<AppImage :src="…" fit="cover" />`；图标类、远程图等不需要压缩的场景显式 `:compress="false"`。
- 多图轮播传 `preview` + `:preview-list` + `:initial-index`（见 `DetailImage.vue`）。
- **DPR 变化不重算**：窗口从 1x 屏拖到 2x 屏而 CSS 宽度不变时，压缩图仍是 1x 分辨率，会略糊。要修得监听 `matchMedia('(resolution: …dppx)')`，目前没有实际场景，先不做。
- **`DetailImageManage` 的缩略图仍是原生 `<img>`**：那是管理面板里的小方块，不参与预览，压缩收益低于接入成本。
- 已知不覆盖：SVG（矢量无需压缩，但会走一遍 fetch 与解码）、动图（WebP 会保留首帧，压缩后失去动画）——片库里两类都少见，命中时按体积判断结果处理。

## 5. 验证方式

- `pnpm exec vitest run test/web/image-compress.test.ts`：预算与尺寸规则（7 例）。
- 浏览器实测（Edge + `playwright-core`，服务端与 `pnpm web dev` 同时跑）：
    - 首页大图卡片：`img.currentSrc` 变为 `blob:`、`naturalWidth ≈ 容器宽 × 2`；
    - 体积小于 200KB 的 400px 图保持 `http://…/image/…` 原地址（未压缩）；
    - 详情页点击海报：`.el-image-viewer__img` 的 `naturalWidth` 等于原图像素，证明预览用的是原图；
    - 控制台无 `pageerror`，卡片尺寸与改动前一致。
