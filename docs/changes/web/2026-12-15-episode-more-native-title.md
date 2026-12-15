# 集卡片「更多操作」改用原生 title

- 日期：2026-12-15
- 模块：web
- 类型：优化

## 背景

集卡片右侧的「更多操作」入口只有一颗图标，此前在外层 `el-dropdown` 上包了一层 `el-tooltip` 并带 `@visible-change` 禁用逻辑，浮层提示对这样的单图标入口没有必要，也增加了嵌套结构与状态判断。

## 涉及文件

| 文件                                         | 改动                                                                                                                                                                     | 原因                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `web/src/components/detail/DetailSeason.vue` | 移除 `el-dropdown` 外层的 `el-tooltip`，`<button class="more">` 直接挂 `title="更多操作"` 与 `aria-label`；同步修改「补文件」菜单注释与 `web/AGENTS.md` tooltip 例外说明 | 简化入口，保留可访问名称与悬停说明 |
| `web/AGENTS.md`                              | tooltip 例外补充「更多操作」纯图标按钮与集类型标签只挂原生 `title`                                                                                                       | 避免后续又改回 tooltip             |

## 行为变化与兼容性

- 悬浮提示改为浏览器原生 `title`（带延迟），不再有 Element tooltip 浮层；菜单功能、点击区域与禁点逻辑不变。
- 「给这一集补文件」占位菜单仍保留 `el-tooltip`：它与下拉菜单共用外层且已有 `:disabled="status.menuOpen"` 约束，不在本次改动内。

## 验证

- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`
- `node scripts/check-vue-tags.mjs`
- 未做浏览器手工验证：悬停与点击菜单的视觉表现待实际页面确认。

## 关联文档

- `web/AGENTS.md`（详情页 tooltip 约定与例外）
