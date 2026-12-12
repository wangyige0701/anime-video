# 图片压缩阈值进设置页、去掉体积上限、加载期流光占位

## 1. 去掉结果体积上限

首版把压缩结果卡在 500KB 以内（超了继续降质量）。这个上限是错的：**占用体积的是像素，不是质量档位**——目标尺寸按显示尺寸算，结果自然收敛到几十 KB；为了凑某个 KB 数去降质量只会掉清晰度。

- 删除 `IMAGE_BUDGET.maxBytes` / `startQuality` / `minQuality` 与逐档降质量的循环，质量固定 0.85。
- 只保留阈值判断：**原图超过阈值就压**，不再有第二条「压到多少」的约束。
- `maxSide 2048` 保留，它是画布内存保护，不是质量取舍。

## 2. 阈值做成设置项

- `utils/imageSettings.ts`：范围常量（50KB–2000KB、步长 10KB、默认 200KB）、`normalizeImageMinBytes()`（夹取 + 对齐步长 + 非法值回落默认）、`describeImageMinBytes()`。
- `stores/imageSettings.ts`：本机 settings 表读写；`App.vue` 在首屏数据前 `initialize()`，第一次渲染就用用户设定的阈值。
- 设置页新增「图片」分组（`views/setting/image.vue` + `components/setting/ImageSettingsCard.vue`），一个滑块 + 右侧数值，说明写清「超过阈值才压、下限 50KB」。
- 阈值进压缩缓存键（`src|目标宽度|阈值`）：改阈值后原来「判定为不压」的结果必须失效重判。
- **下限 50KB 是刻意的**：允许调低，但不允许调成 0，否则小图标、渐变底这类没有收益的图也要过一遍解码与重编码。

## 3. 流光占位

首版是「暗色块 + 白色扫光」，被否两次：黑块脏、白光突兀。最终换成成熟骨架屏范式（Material / Spotify）：**半透明玻璃块 + 10° 斜向柔光扫过**。

- 底色 `rgba(#fff, 0.1)`，扫光 `mid → highlight → mid`（0.13 / 0.17），`100deg` 倾角，`background-size: 250%`，1.8s 一道。
- 三档颜色放在 `themes.scss` 的 `shimmer-*`（按规范登记进 `$theme` 映射），当前五套主题取同一组白蒙版：不掺黑（脏块）、不掺主题色（亮背景主题上糊成一片）。
- 1px 内描边 `rgba(#fff, 0.07)`：白蒙版在深海蓝这类亮背景上很淡，没有描边看不出图片位。
- **只在进入视口后展示**：IntersectionObserver 的 `rootMargin` 从 200px 提到 400px，滚动快的用户滑到眼前时动画已经在跑。
- **最短展示 300ms**：本地图几十毫秒就加载完，不托底会闪一下就没。
- 相位一致：`utils/shimmer.ts` 读全局 `--shimmer-duration`、按全局零点算负 `animation-delay`，写进每个占位的 `--shimmer-phase`。实测同一屏 13 个占位相位差 < 5ms。
- 类名用 `is-shimmering` 而不是 `is-loading`：el-image 自己也用 `is-loading`，同名会让占位在未进入视口时冒出来。
- 加载前的 `src` 是 1×1 透明 GIF 而不是空串：el-image 会把空串写成 `<img src="">` 并渲染「加载失败」。

## 4. 验证

- `test/web/image-compress.test.ts`（8 例）+ `test/web/image-settings.test.ts`（5 例）：阈值覆盖、上下限、步长、非法值。
- `vue-tsc`、`pnpm --filter web build`、`check-vue-tags`、`check-undefined`。
- Edge 实测：
    - 首屏只有视口附近 10 张加载，其余停在 1×1 占位；滚动后新图 `is-shimmering` 出现并在 1s 内消失；
    - 设置页滑块 200KB → 点击调到 500KB → 刷新保持；阈值 500KB 时 441KB 原图不再压（blob 数 0），调到 60KB 后被压；
    - 五个主题（星夜紫 / 深海蓝 / 薄荷青 / 樱花粉 / 日落橙）分别截图：占位都是同底色系的玻璃块 + 斜向柔光，无黑块、无硬白条，`pageerror` 为 0。

## 5. 未验证

- 安卓壳真机（`requestAnimationFrame` 与伪元素动画按 Chromium 同源推断）；
- 真机滚动时的观感（仅桌面 Edge + 模拟宽度）。
