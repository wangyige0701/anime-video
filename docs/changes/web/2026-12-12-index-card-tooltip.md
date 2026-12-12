# 首页卡片动作提示统一为 `el-tooltip`：收藏与移除

- 日期：2026-12-12
- 模块：web
- 类型：修复

## 背景

详情页的动作提示在上一轮已统一为 `el-tooltip`（`2026-12-12-detail-tooltip-unify`），但首页卡片右下角的收藏按钮仍是原生 `title`：悬停后要等系统延迟，浮层是浏览器的浅色系统提示，和详情页的深色浮层不是一套观感。收藏页、历史页复用同一张卡片骨架，移除按钮同理。

## 改法

`EntryCard.vue` 的两处动作按钮（收藏、移除）改为 `el-tooltip` 包裹，参数与详情页一致：`show-after=300`、`hide-after=0`、`enterable=false`。

- 卡片按钮贴在海报下沿，`placement` 取 `top`：`bottom` 会盖住卡片标题。
- tooltip 的根是 Fragment，只把 `<button>` 当触发元素，不影响 `.card-actions` 的绝对定位与 `.card-action` 的右下角锚点，也不影响 `pointer-events` 与悬停淡入。
- 收藏文案随状态在「加入收藏 / 取消收藏」之间切换，按项目约定抽成 `computed`（`collectLabel`），模板里不再写三元；`aria-label` 继续跟随同一文案。
- 移除按钮沿用使用方传入的 `removeTitle`（收藏页「取消收藏」、历史页「删除这条记录」），不做兜底重写。

这三类保留原生 `title` 的例外（`Transition` 子节点、`el-popover` / `el-dropdown` 的 reference、纯文本省略）都不适用：按钮是普通元素，既不是弹层触发器，也不是文本省略。

## 涉及文件

| 文件 | 改动 |
| --- | --- |
| `web/src/components/index/EntryCard.vue` | 收藏 / 移除按钮包 `el-tooltip`，新增 `collectLabel` computed，去掉 `:title` |
| `web/AGENTS.md` | 提示约定从「详情页的动作提示」扩为通用「动作提示」，补卡片按钮的 placement 说明 |

## 行为变化与兼容性

- 首页、搜索结果、收藏页、历史页的卡片共用同一组件，一处改动四个页面一起生效。
- 点击收藏 / 移除仍走 `@click.stop.prevent` 与 `data-no-drag`，不触发卡片跳转、不参与拖拽合并；无接口与数据结构变化。

## 验证

- `pnpm --filter web type-check`、`check-undefined`、`check-vue-tags` 通过。
- Edge（playwright-core，1440×950，`127.0.0.1:3021` 真实首页）实测：
  - 首页 40 张卡片都有 `.card-action`；按钮上不再有 `title` 属性；
  - 悬停未收藏卡片 → 浮层「加入收藏」，浮层水平居中在按钮上方（按钮 x 311–337，浮层 288–360），不遮标题；
  - 点击后 URL 不变（没有误触卡片跳转）、`aria-pressed` 变 `true`、按钮加 `is-active`、再悬停浮层变「取消收藏」；
  - 再点一次还原为未收藏状态，确认没有留下脏数据；
  - 全程 0 `pageerror` / 0 console error。
- 未验证：收藏页 / 历史页的移除按钮悬停（本机收藏与历史均为空，选择器数量为 0）。它与收藏按钮同属一个组件、同一段模板，参数完全一致。
