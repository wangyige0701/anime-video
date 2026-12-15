# Bangumi 同步步骤切换独立记录滚动位置

- 日期：2026-12-15
- 模块：web
- 类型：修复

## 背景

匹配 / 确认资料 / 确认剧集三个步骤共用对话框里同一块 `el-scrollbar`。切到下一步时滚动区仍是上一个板块的位置（通常停在底部），新板块一进来就偏离顶部，需要手动滚回去；回到上一步同样丢失原来的阅读位置。

## 目标与取舍

- 每个面板（步骤 + 是否已开始的状态）各自记录自己的 `scrollTop`，回到同一面板恢复，首次进入的面板从顶部开始。
- 选择在 `SyncDialog.vue` 内用 `Map<stepKey, number>` 记录，不引入全局状态或路由：滚动位置只对本次打开的对话框有意义，关闭后清空即可。
- 位置从 `@scroll` 事件载荷（`{ scrollTop }`）记录，不读 `ElScrollbar` 实例内部字段：`wrapRef` 是 `Ref<HTMLElement | undefined>`，之前误按 `HTMLElement` 读取，`?.scrollTop` 永远取到 `undefined`，等于每次都记 0。

## 涉及文件

| 文件                                                    | 改动                                                                                                                                                                       | 原因                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `web/src/components/detail/bangumi-sync/SyncDialog.vue` | 记录 `currentScrollTop` / `scrollTops`；以 `step:started` 作为滚动键；`watch(stepKey)` 保存旧键并在 `nextTick` 后 `setScrollTop()` 恢复新键；`useTemplateRef('scrollRef')` | 步骤切换时保留每块独立滚动位置 |
| `docs/modules/web/bangumi-sync.md`、`web/AGENTS.md`     | 补充步骤独立滚动说明                                                                                                                                                       | 文档与实现一致                 |

## 实现要点

- `onBodyScroll({ scrollTop })` 同时更新 `currentScrollTop` 与 `scrollTops.get(scrollKey)`；切换步骤时先把旧键写为最后一次滚动值，再把新键设为 `scrollTops.get(next) ?? 0`，等待 DOM 更新后调用 `scrollRef.value?.setScrollTop(...)`。
- `step:started` 作为键：开始前是说明卡片，点「开始同步」后同一步变成匹配面板，两者内容完全不同，应当按新面板回到顶部。
- 键盘/浏览器滚动条触发的 `@scroll` 与 `setScrollTop()` 设置后的滚动事件都会走同一个记录函数，不额外依赖组件内部状态。

## 行为变化与兼容性

- 只影响同步对话框的滚动体验，不影响数据与请求。
- 关闭对话框重新打开时 `scrollTops` 重建，所有步骤从顶部开始。

## 验证

- `pnpm --filter web type-check`
- `pnpm --filter web exec vite build`
- `node scripts/check-vue-tags.mjs`、`git diff --check`
- 未做浏览器手工验证：需要实际打开同步对话框在长列表上切换三步并回退，确认滚动位置保持/首次进入回顶。

## 关联文档

- `web/AGENTS.md`（详情页 Bangumi 同步）
- `docs/modules/web/bangumi-sync.md`（步骤滚动位置）
