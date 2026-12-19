# 移动端详情页信息面板改为键值网格与统一胶囊标签

- 日期：2026-12-19
- 模块：web
- 类型：优化

## 背景

上一版窄屏把「状态 / 上线时间 / 类型」排成三行左对齐：标签与值同行并排、行间 4px、块间 8px；三行值的字号分别是 14px（状态）、13px（日期）、12px（类型标签），标签宽度还导致值起始位置不对齐（x=191 与 x=215）。类型标签是小方框，内边距 `3px 5px`、间距 `4px`，整体层级、字号和间距节奏都不统一，用户反馈「布局还是太丑，不同类型之间的间距还不统一，参考成熟设计」。

## 参考与方案

参考 AniList / Bangumi / B 站番剧详情页资料区的成熟做法：

- **键值网格**：字段标签在上（12px 次要色）、值在下（13px / 500），状态与上线时间并排两列、列宽相等，阅读时字段起点固定对齐；类型仍独占下一行，把卡片整宽留给标签换行。
- **统一节奏**：标签到内容统一 `6px`，同行列距 `10px`，行块之间 `12px`；状态、上线时间、类型标签统一 13px/12px 的层级关系，不再混用 14/13/12。
- **胶囊标签**：类型标签与站内「待补」等标签同一视觉语言——去描边、`border-radius: 100px`、`padding: 5px 8px`、白 8% 半透明底、`gap: 6px`，不再是拥挤的小方框。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/components/detail/DetailMetadata.vue` | 仅 `@include device.mobile`：改用两列 grid，`gap: 12px 10px; padding: 12px 10px`；`.item` 纵向 `gap: 6px`，标题 12px/1.2、次要色；状态与日期 `order: 1` 并排，类型 `order: 2; grid-column: 1 / -1` | 字段起点对齐、卡片高度贴合海报、标签区间距统一 |
| `web/src/components/detail/DetailStatus.vue` | 仅窄屏 `.status-container`：`font-size: 0.8125rem; line-height: 1.25`，保留 `font-weight: 500` 与语义色 | 与日期值统一字号字重 |
| `web/src/components/detail/DetailDate.vue` | 仅窄屏 `.date-container`：补 `font-weight: 500; line-height: 1.25; color: l-8` | 与状态值统一层级与基线 |
| `web/src/components/detail/DetailTypes.vue` | 仅窄屏：`.types-container` `gap: 6px`；`.type-selected-item` `padding: 5px 8px`、`line-height: 1`、`color: l-8`、`background-color: rgba(#fff, 0.08)`、去描边、`border-radius: 100px` | 类型胶囊与站内标签统一、松紧一致 |
| `web/AGENTS.md` | 更新移动端适配章节的详情信息面板窄屏规则与实测数值 | 防止回退到旧布局 |

## 行为变化与兼容性

- 仅 `@include device.mobile` 断点样式变化；桌面详情页的三列竖线信息卡与类型选择弹层不变。
- DOM 结构、数据、交互与可编辑性不变；手机端类型标签仍为只读展示。
- 系列详情页与季详情页共用 `DetailMetadata`，两页同时生效；季详情页带「主系列」入口时卡片位置照旧，不发生横向溢出。

## 验证

- `pnpm exec oxfmt`、`git diff --check`、`node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs` 通过。
- `pnpm --filter web type-check` 与 `pnpm --filter web build` 通过。
- Edge + playwright-core 实测系列详情页 390×844（模拟 10 个类型标签）：
  - `.detail-metadata` 214×173（海报 116×174，底部误差 1px），`padding: 12px 10px`、`gap: 12px 10px`、`overflow-x: false`；
  - `.status.item` 与 `.date.item` 各 91×36.6（状态 x=163、上线时间 x=264，列宽相等）；标签 12px、值 13px/500；
  - `.types.item` 192 宽，`.types-container` `gap: 6px`，10 个胶囊排 3 行（4/3/3），单行宽度和 181.8 / 144 / 144 ≤ 192，行间距实测 6px；
  - 320 / 360 宽无溢出（320 下 2 列胶囊、320 日期仍单行），360 下 3/3/3/1 行；五套主题配色下标签与值对比度正常，控制台无 Vue 告警（仅模拟 SSE 噪声）；
  - 季详情页 390×844 复用布局正常（信息列含 `host-link` 时卡片 214×173、无溢出）；桌面 1280 宽仍为三列 206px 单元格布局。

## 关联文档

- `web/AGENTS.md`（移动端适配）
- 背景变更：[2026-12-19-mobile-detail-metadata-layout](2026-12-19-mobile-detail-metadata-layout.md)
