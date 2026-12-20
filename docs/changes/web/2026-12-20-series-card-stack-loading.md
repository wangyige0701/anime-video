# 合并卡片叠层图片加载/失败状态优化

- 日期：2026-12-20
- 模块：web
- 类型：优化

## 背景

主页合并列表项在主图加载中能直接看到背后的子系列图片与黑色背景，很突兀；子图加载失败后直接显示浏览器破图。要求不把主图已有的流光占位/失败占位简单搬给子系列图片，而是结合叠层只在左上露出 8~24px 的布局选最合适方案。

## 目标与取舍

- **主图加载动画本身不变**：`AppImage` 仅新增 `'is-ready': phase === 'ready'` 状态类，原 `is-shimmering` 流光与失败占位样式不变；
- `EntryCard` 的 `.img-wrap` 加不透明主题底色 `d-8`，主图加载/失败时不透出背后的叠层（避免透明叠成发黑画面）；
- `SeriesCard` 叠层默认 `opacity: 0`，仅当主图 `.img-wrap .is-ready` 时淡入（`:has()`），`transform/opacity` 过渡；
- 子系列图片按地址记录 `loading/ready/error`：加载中 `img opacity: 0`、只露主题深色渐变背卡（`d-6 → d-8`、`l-2` 描边）；就绪 `opacity: 1` 淡入；失败标记 `error` 后移除 `<img>` 只留背卡，不出现破图；图片列表变化时清理已不存在的地址状态；
- 叠层仍 `pointer-events: none` / `aria-hidden="true"`，不影响悬停、点击与拖拽。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/common/AppImage.vue` | 根 `el-image` 增加 `is-ready` 类 | 给父级提供主图就绪信号 |
| `web/src/components/index/EntryCard.vue` | `.img-wrap` 加不透明底色 `d-8` | 主图加载/失败时不透底 |
| `web/src/components/index/SeriesCard.vue` | 叠层状态机、按状态渲染 `<img>`、背卡渐变与淡入过渡 | 子图加载/失败不突兀、不破图 |
| `web/AGENTS.md`、`docs/modules/web/series-merge.md` | 记录叠层加载态约束 | 长期约束 |

## 验证

- 真实浏览器（Edge + playwright-core）mock `/data/series` 返回合并组与单张卡片，图片分别延迟 1.5s（主图）、2.4s（子图正常）、404（子图失败）：
  - t=350ms 主图 `is-shimmering`、`.stack` `opacity: 0`，不露叠层；
  - t=1750ms 主图 `is-ready`、`.stack` `opacity: 1`，正常子图仍 `is-loading` 且 `img opacity: 0` 只露渐变背卡，失败子图 `is-error` 且无 `<img>`；
  - t=3150ms 正常子图 `is-ready` 且 `img opacity: 1`，失败层仍无 `<img>`；截图核对无黑底/破图；
- `pnpm --filter web type-check` 通过。

## 关联文档

- `docs/modules/web/series-merge.md`
- `web/AGENTS.md`

## 后续修正（2026-12-20）

- `EntryCard` 的 `.img-wrap` 铺不透明深色底 `d-8` 会把主图的半透明白玻璃流光压成近黑块，违背「流光靠页面主题底色透出、不发黑」的配色规则，已移除该背景色。
- 防止叠层透出仍由 `SeriesCard` 的 `.stack` 在主图 `is-ready` 前保持 `opacity: 0` 承担，不需要也不应该在 `.img-wrap` 铺深色遮挡。详见 [2026-12-20-card-shimmer-theme-bg](2026-12-20-card-shimmer-theme-bg.md)。
