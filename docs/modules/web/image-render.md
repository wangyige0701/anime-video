# 图片渲染：按显示尺寸压缩 + 流光占位

## 1. 职责边界

`components/common/AppImage.vue` 是列表与详情页共用的图片渲染件，替代直接使用 `el-image`：

- **负责**：进入视口后才加载；按容器实测宽度把原图缩到「显示尺寸 × DPR」再显示；加载期给出流光占位；点击预览时给出原图。
- **不负责**：不改原图文件、不做服务端缩略图、不缓存到磁盘、不处理视频预览图（那是 `VideoPlayer` 的轨道）。

`utils/imageCompress.ts` 负责「要不要压、压到多大」与画布重编码；`utils/shimmer.ts` 只负责占位动画的相位；组件与 hook 只决定「什么时候开始」。

## 2. 状态与数据流

```text
props.src（原图地址）
   └─ onMounted
        ├─ lazy=false → begin()
        └─ lazy=true  → IntersectionObserver（提前 400px）→ begin()

begin(src)
   ├─ phase = 'loading'，占位动画上场（`--shimmer-phase` 按全局时钟算）
   ├─ compressImageForDisplay(src, { displayWidth, minBytes })
   │     ├─ fetch(src, credentials: include, cache: force-cache)
   │     ├─ blob.size <= minBytes → null（不压）
   │     ├─ createImageBitmap → planImageCompression()
   │     ├─ createImageBitmap(resizeQuality: 'high') → canvas → toBlob(webp, 0.85)
   │     └─ URL.createObjectURL(blob)
   ├─ displaySrc = 压缩结果或原图   → <img> 加载
   └─ @load → 至少展示 300ms 后 phase = 'ready'（占位消失）
        @error → phase = 'error'（el-image 默认「加载失败」）
```

- 加载前 `displaySrc` 是 1×1 透明 GIF，不是空串：el-image 会把空串写成 `<img src="">`，浏览器判定失败并渲染「加载失败」。
- 预览：`preview` 为真时把 `previewList`（缺省为 `[src]`）原样交给 `el-image`，**永远指向原图**。
- 切换图片：`watch(src)` 回到占位态并重新 `begin()`；旧结果按 `src !== loadingSrc` 丢弃。
- 失败：CORS、解码、画布异常一律返回 `null`，退回原图；真正 404 由 el-image 的错误态表达。

## 3. 压缩规则

阈值由设置页控制（设置 → 图片 → 压缩阈值），存在本机 settings 表。

- 滑块 50–2000KB、步长 10KB、默认 200KB，带 **50 / 500 / 1000 / 2000** 四个刻度（刻度点与刻度文字，点刻度可直接跳到该值）。
- 右侧数字默认是**纯文本外观的输入框**：点一下即全选进入编辑，可直接敲精确值（拖滑块调不到 1480 这种数）；输入越界会被夹到 50–2000，清空回车回到当前值。
- 改完立即生效：阈值进压缩缓存键（`src|目标宽度|阈值`），旧的「不压」判定随之失效。

| 项       | 取值                       | 说明                                                                         |
| -------- | -------------------------- | ---------------------------------------------------------------------------- |
| 阈值     | 50–2000KB，默认 200KB      | **超过才压**。50KB 下限是刻意的：不允许「什么都压」                          |
| 结果体积 | **不设上限**               | 体积由像素决定；目标按显示尺寸算，结果自然收敛。为凑 KB 数降质量只会掉清晰度 |
| 尺寸     | 显示宽度 × DPR，DPR 封顶 2 | 3x 屏多出的像素肉眼分辨不出                                                  |
| 单边     | 240–2048                   | 下限防高分屏压糊，上限防超宽横幅撑爆画布                                     |
| 尺寸容差 | 原图比目标宽 25% 以内不缩  | 400px 对 366px 只差 9%，为十几 KB 掉尺寸不值                                 |
| 质量     | 固定 0.85                  | WebP 0.85 ≈ JPEG 0.9，75–85 区间的上沿                                       |

其它约束：

- **体积超标但尺寸合适时走原尺寸重编码**（不缩小），只有真正超出容差才改尺寸。
- **并发 3**：解码 + 编码都在主线程，一屏几十张同时跑会连成几十毫秒的长任务。
- **缓存键 `src|目标宽度|阈值`**：列表与详情页显示尺寸不同各压一份；阈值改了要让原来「判定为不压」的结果失效，所以阈值也进键。上限 64 条，淘汰时 `revokeObjectURL`。
- 跨域图（Bangumi 远程封面）没有 CORS 头，`fetch` 必然失败并退回原图——`CreateEntryDrawer` 因此仍用 `el-image`。

## 4. 流光占位

用的成熟骨架屏范式（Material / Spotify 一脉）：**半透明玻璃块 + 斜向柔光扫过**。不是窄白条（在深块上像一道激光），也不是黑块（彩色页面上是一块脏斑）。

- **结构**：伪元素盖在 el-image 根上（不额外加 DOM、不改使用方布局），`inset: 0`。
- **底色**：`rgba(#fff, 0.1)`（`shimmer-bg`）——页面底色的白色提亮，五个主题下都表现为「同色、稍亮」，不发黑。
- **扫光**：`linear-gradient(100deg, …)`——**10° 倾角**，水平扫光看起来像一块板在平移，带角度才有光掠过表面的感觉。三段 `mid → highlight → mid`（0.13 / 0.17）让光带边缘柔和，没有硬边。
- **尺寸**：`background-size: 250%`，光带约覆盖 85% 容器宽，行经时是一整段柔光而非一条线。
- **节奏**：`--shimmer-duration` 在 `assets/root.scss`，1.8s 一道；再快会闪、再慢像静止。
- **只在视口内可见**：观察器提前 400px 开始加载，滚动快的用户进到眼前时动画已经在跑，而不是刚插入。
- **最短展示 300ms**：本地图几十毫秒就加载完，不托底会闪一下就没——比没有动画更难受。
- **相位一致**：CSS 拿不到「已经流逝的时间」，`utils/shimmer.ts` 用全局零点算出负 `animation-delay` 写到 `--shimmer-phase`，所有占位对齐到同一条时间轴；五主题实测同一屏 13 个占位相位差 < 5ms。
- **轮廓**：1px 内描边 `rgba(#fff, 0.07)`。底色是白蒙版，深海蓝这类亮背景主题上块面很淡，没有描边看不出图片位。
- 类名是 `is-shimmering`，不能叫 `is-loading`：el-image 自己也用 `is-loading` 标记内部加载态，同名会让占位在未进入视口时就冒出来。

配色变量 `shimmer-bg` / `shimmer-mid` / `shimmer-highlight` 定义在 `themes.scss`（虽然五套主题当前取同一组白蒙版，但按规范放在主题里，将来做主题专属调色只改一处）。

## 5. 扩展点与已知限制

- 新页面统一用 `<AppImage :src="…" fit="cover" />`；图标、远程图等不需要压缩的场景 `:compress="false"`。
- 多图轮播传 `preview` + `:preview-list` + `:initial-index`（见 `DetailImage.vue`）；详情页把 `:lazy` 关掉，否则轮播切到视口外的图会先空一下。
- **DPR 变化不重算**：窗口从 1x 屏拖到 2x 屏而 CSS 宽度不变时，压缩图仍是 1x 分辨率，会略糊。
- `DetailImageManage` 的缩略图仍是原生 `<img>`，不参与预览，未接入。
- SVG 会走一遍 fetch 与解码；动图（GIF）压缩后只剩首帧，片库里两类都少见。

## 6. 验证方式

- `pnpm exec vitest run test/web/image-compress.test.ts test/web/image-settings.test.ts`：预算、阈值归一化、上下限与步长。
- 浏览器实测（Edge + `playwright-core`，服务端与 `pnpm web dev` 同时跑）：
    - 首屏只有视口附近 10 张加载，其余停在 1×1 占位（懒加载生效）；
    - 滚动后新图 `is-shimmering` 出现，1s 内消失；
    - 阈值设 500KB：441KB 的原图不再压缩（全站 blob 数 0）；设 60KB：同一张图被压缩；
    - 详情页点击海报：`.el-image-viewer__img` 的 `naturalWidth` 等于原图像素；
    - 控制台无 `pageerror`，卡片尺寸不随加载变化。
