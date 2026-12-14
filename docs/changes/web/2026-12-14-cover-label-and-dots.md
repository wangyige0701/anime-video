# 调整季卡归属标记和多图轮播分页器

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

按季展示时，所属系列长标题贴在海报右上方，可能盖住左上角的“上次看到”；详情页图集增大后，全部轮播圆点在窄屏会溢出。

## 目标与取舍

所属系列标记移到海报左下方；悬停卡片时，仅在文本溢出的情况下滚动展示全文，系统要求减少动态效果时不滚动。图片超过 7 张时只显示当前图片附近 5 个圆点，并显示“当前/总数”，保留任一图片的轮播可达性。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/index/SeasonCard.vue` | 移动标记并滚动长文本 | 避开最近观看标识 |
| `web/src/components/detail/DetailImage.vue`、`web/src/utils/imageDots.ts` | 限制圆点数量并显示页数 | 多图时保持分页器在视口内 |
| `test/web/image-dots.test.ts` | 覆盖空图、少量图及多图首尾 | 验证圆点窗口边界 |

## 行为变化与兼容性

只改变展示布局，不改变图集内容、轮播顺序或持久化数据。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/web/image-dots.test.ts --maxWorkers=2`：2 个用例通过。
- `git diff --check` 通过。桌面界面未手工验证。

## 关联文档

- `web/AGENTS.md`
- `docs/modules/web/entry-display.md`
