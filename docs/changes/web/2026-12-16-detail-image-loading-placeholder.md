# 详情页图集补充流光加载占位

- 日期：2026-12-16
- 模块：web
- 类型：修复

## 问题

从首页点进系列 / 季详情页时，海报区域先露出「暂无图片」约 200ms，随后图片直接出现，没有列表卡片那样的流光加载过渡（用户反馈「详情页的图片是不是没有加载效果」）。原因有两层：

1. 详情数据（`getSeriesDetail()` / `getSeasonById()`）返回前 `displayImages` 是空数组，`DetailImage` 把空数组当成真正的空图集，渲染了「暂无图片」，没有等待态。
2. 列表点进详情时首图已经在列表卡片压好进缓存，`useAppImage` 的 `peekDisplayImage()` 直接挂 blob 跳过 300ms 占位动画（这是为了避免缓存图闪流光），因此数据到位后也没有任何加载过渡。

冷启动直接打开详情页时分两段：数据等待期显示「暂无图片」，之后 `AppImage` 才有自己的流光占位。

## 改动

| 文件 | 改动 | 目的 |
| --- | --- | --- |
| `web/src/assets/root.scss` | 把 `.is-shimmering::after` 流光占位样式从 `AppImage.vue` 的 scoped 样式提为全局类（与 `@keyframes image-shimmer` 放一起） | 详情页骨架不在 `AppImage` 子树里，scoped 选择器命中不到；两处共用同一套配色、描边、扫光与相位变量 |
| `web/src/components/common/AppImage.vue` | 移除已迁出的 `<style scoped>` 区块 | 无重复样式 |
| `web/src/components/detail/DetailImage.vue` | 新增 `loading?: boolean` prop；`showPlaceholder = loading && images.length === 0` 时给 `.image-wrap` 挂 `is-shimmering` 与 `shimmerStyle`（`shimmerPhase()` 对齐全局时钟），隐藏「暂无图片」与管理按钮 | 数据等待期用海报同尺寸流光占位，不再闪「暂无图片」；数据到位后占位让位给真实图集（真正空图集仍显示「暂无图片」） |
| `web/src/views/[seriesId]/[name].vue`、`web/src/views/season/[seasonId]/[name].vue` | `<DetailImage>` 传 `:loading="status.waiting"` | 两页共用同一等待状态；图片到位后 `images.length > 0` 自动撤下占位，不会遮住已加载的图 |
| `web/AGENTS.md`、`docs/modules/web/image-render.md`、`docs/modules/web/season-detail.md` | 记录全局 `.is-shimmering`、详情页加载占位与数据/占位衔接 | 后续改图片加载时不再把规则挪回 scoped 或退回「暂无图片」 |

## 行为变化与兼容性

- 冷启动 / 列表点进详情都先出现海报区域的流光占位（数据请求真实进行中），数据到位后直接显示图片；缓存图仍然不会在 `<img>` 层叠加假动画。
- `DetailImage` 的 `loading` 默认 `false`，不传的调用方行为不变；真正空图集（加载完成后仍无图）照旧显示「暂无图片」。
- 不改压缩、缓存、`peekDisplayImage()` 行为；`AppImage` 的 API 与样式表现不变（类名与视觉效果一致，只是移到全局）。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check` 通过。
- Edge + `playwright-core`（1440×900）SPA 点击首页卡片实测：`.image-wrap` 从 t≈283ms 挂 `is-shimmering`（`::after` 有内容，未出现「暂无图片」）到 t≈479ms 撤下并显示缓存 blob；无 `pageerror`。
