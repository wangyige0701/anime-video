# 修复卡片加载流光被深色底压成黑块

- 日期：2026-12-20
- 模块：web
- 类型：修复
- 涉及模块：web

## 背景

用户反馈图片加载时的流光原来适配主题色，现在变成黑色。排查 `git log` 与计算样式：

- 流光本身没变：`.is-shimmering::after` 仍是 `shimmer-bg: rgba(#fff, 0.1)`、`shimmer-mid: rgba(#fff, 0.13)`、`shimmer-highlight: rgba(#fff, 0.17)` 的半透明白玻璃与斜向柔光，设计上叠在页面主题渐变上呈「同色、稍亮」（`themes.scss` / `root.scss`）。
- `2026-12-20-series-card-stack-loading`（`bab017b`）给 `EntryCard.vue` 的 `.img-wrap` 加了 `background-color: map.get(token.$theme, 'd-8')`（不透明主题深色），原本是想遮住主图加载/失败时背后的合并叠层。
- 实测星夜紫主题：`.app .container` 背景是 `radial-gradient(circle at 50% 0%, rgb(101, 80, 209), …), linear-gradient(rgb(117, 92, 242), …)` 的亮主题渐变；`.img-wrap` 的 `d-8` 计算值为 `rgb(37, 29, 77)`，把页面底色完全盖住。白色 10% 玻璃叠在它上面混合出的仍是近黑深紫块，就是用户看到的「黑色流光」。
- 实际上防叠层透出已经由 `SeriesCard` 负责：`.series-card .stack { opacity: 0 }`，仅在主图 `.img-wrap .is-ready` 后淡入（`:has()`）；主图加载中/失败时叠层不可见，`.img-wrap` 不需要不透明底色。

## 修复

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/index/EntryCard.vue` | 删除 `.img-wrap` 的 `background-color: d-8`，恢复透明并加约束注释 | 让半透明流光重新叠在页面主题渐变上，恢复主题色占位 |
| `docs/modules/web/image-render.md` | 流光底色条目补充「宿主容器必须透明、不能铺不透明深色底」 | 防止后续为了遮挡再次压黑占位 |
| `docs/modules/web/series-merge.md`、`web/AGENTS.md` | 移除「`.img-wrap` 铺 `d-8`」的约定，改为说明由 `.stack` 的 `opacity: 0` 隐藏叠层 | 文档与实现一致，避免误改回来 |
| `docs/changes/web/2026-12-20-series-card-stack-loading.md` | 追加「后续修正」说明 | 保留历史记录不篡改结论 |

`SeriesCard` 的叠层加载状态机、背卡渐变、`is-ready` 信号与子图 `loading/ready/error` 处理均未改动；`DetailImage`、`AppImage`、`shimmer.ts` 未改动。

## 验证

- Chromium 实际页面计算样式：
  - 修复前 `.entry-card .img-wrap` 的 `background-color` 为 `rgb(37, 29, 77)`（`--theme-dark-8`），父级 `.container` 为亮主题渐变；
  - 修复后 `.img-wrap` 的 `background-color` 为 `rgba(0, 0, 0, 0)`，`::after` 的白色蒙版与页面主题背景正常叠加（主题色透出）。
- 合并卡片加载态：主图未 `is-ready` 时 `.stack` 为 `opacity: 0`，叠层不露出；就绪后 `.stack` 淡入，原有行为不变。
- `pnpm --filter web type-check`、`pnpm --filter web build`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs`、`git diff --check`、`pnpm exec vitest run` 通过。

## 关联文档

- `docs/modules/web/image-render.md`
- `docs/modules/web/series-merge.md`
- `web/AGENTS.md`
