# 季卡片所属系列横幅避开收藏按钮并连续滚动

- 日期：2026-12-14
- 模块：web
- 类型：修复

## 背景

首页按季展示时，所属系列横幅位于海报下缘，收藏按钮位于同一行的右下角。横幅原本只按海报总宽度限制，长标题滚动到末尾会被按钮遮住；滚动动画使用往返模式，也不符合连续循环展示的预期。

## 目标与取舍

沿用现有横幅与收藏按钮位置，给横幅右侧固定留出按钮占用的宽度与间距。溢出文字只在悬停时滚动，复制一份文字接在末尾，使每轮动画的末帧与下一轮首帧视觉衔接。系统要求减少动态效果时仍不启动动画。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/index/SeasonCard.vue`、`web/src/utils/hostBadgeScroll.ts` | 横幅右侧预留 38px；溢出文字双份接续、线性循环 | 避免遮挡和末尾倒放 |
| `test/web/host-badge-scroll.test.ts` | 覆盖循环位移和不需滚动的边界 | 防止按溢出宽度而非完整文字宽度计算位移 |
| `docs/modules/web/entry-display.md` | 更新季卡角标位置说明 | 原表格仍写成右上角，与实际布局不符 |

## 行为变化与兼容性

长所属系列标题的滚动区域不再延伸到收藏按钮下方，滚到末尾后连续从副本接续，不再倒放。卡片跳转、收藏与滚动触发方式不变；不涉及接口或持久化数据。

## 验证

- `pnpm exec oxfmt web/src/components/index/SeasonCard.vue web/src/utils/hostBadgeScroll.ts test/web/host-badge-scroll.test.ts`、`pnpm --filter web type-check`、`pnpm --filter web build` 通过。
- `node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs`、`git diff --check -- web` 通过。
- `pnpm exec vitest run test/web/host-badge-scroll.test.ts --maxWorkers=2` 通过；未运行全量单测。
- 未在实际首页数据中手工检查不同窗口尺寸与主题下的显示。

## 关联文档

- `web/AGENTS.md`“首页按季卡片”与“样式与主题”
- `docs/modules/web/entry-display.md`
