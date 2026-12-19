# 移动端详情页信息面板与类型标签栏布局优化

- 日期：2026-12-19
- 模块：web
- 类型：优化

## 背景

移动端 390px 宽度下系列详情页的 `.detail-metadata` 只有 214px 宽；原布局给面板 `padding: 10px 12px`、行间距 `10px 14px`，类型区「类型」标题与标签 chips 并排，chips 容器还有 `gap: 6px`、`padding: 2px`、chip `padding: 3px 6px`。结果是类型标签实际可用宽度只有 158px，10 个标签排成 4 行，行末常有剩余空间却放不下下一个标签而换行。

## 目标与取舍

- 优先把横向空间让给标签，而不是改字号或隐藏标签：类型标题单独占一行（`.types` 改为 `flex-direction: column; align-items: flex-start; gap: 4px`，标题 `padding-top: 0`），chips 可用宽从 158px 增到 192px。
- 面板外边距从 `padding: 10px 12px` 收到 `10px`，行间距 `gap` 从 `10px 14px` 收到 `8px 10px`；`.item` 内标签与值 `gap: 6px → 4px`（固定 `min-height: 24px` 保持基线）。
- chips 容器去掉白占宽度的 `padding: 2px` 并改 `gap: 4px`，chip 内边距 `3px 6px → 3px 5px`；保持字号 `0.75rem` 与移动端禁用指针/悬停的既有设定。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/DetailMetadata.vue` | 仅 `@include device.mobile`：收紧内外间距；`.types` 改纵向堆叠让标签占满整行 | 390px 下面板更紧凑、标签区拿到最大宽度 |
| `web/src/components/detail/DetailTypes.vue` | 仅 `@include device.mobile`：`.types-container` gap/padding、`.type-selected-item` 内边距收紧 | 每行多容纳一个标签，消除行末无意义留白 |
| `web/AGENTS.md` | 移动端适配章节新增详情信息面板窄屏排布约束与实测数值 | 防止回退到标题并排/大内边距 |

## 行为变化与兼容性

- 仅移动端断点样式变化；桌面详情页信息面板与标签栏不变。
- DOM 结构、交互与数据不变；类型标签仍不可在手机端点开选择面板。

## 验证

- `pnpm --filter web type-check` 通过；`node scripts/check-vue-tags.mjs` 通过。
- Edge + playwright-core 390×844 实测（10 个类型标签）：
  - `.detail-metadata` 宽 214、高 170，`padding: 10px`、`gap: 8px 10px`；
  - `.types.item` 宽 192、高 84，`.types-container` 宽 192、`gap: 4px`、`padding: 0`；
  - 标签首行 `TV / 剧场版 / OVA / 日本` 共 4 个（x 163→322.8，未越界 355），10 个标签排 3 行；改前每行 3 个、共 4 行。
  - 控制台仅 SSE MIME 模拟噪声，无 Vue 告警。
- 仅样式改动，无新增自动化用例。

## 关联文档

- `web/AGENTS.md`（移动端适配）
