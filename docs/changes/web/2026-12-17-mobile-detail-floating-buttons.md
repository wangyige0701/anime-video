# 移动端详情页「回到顶部」与「全部关闭」按钮重叠

## 问题

移动端系列详情页滚过 400px 后，右下角「回到顶部」与季面板的「全部关闭」叠在一起，「回到顶部」盖住部分「全部关闭」。

根因：`IndexFilterBar` 把实测高度发布到 `:root` 的 `--filter-sheet-h`，供全局 `FloatingTools` 避让首页底部筛选栏。首页在 `App.vue` 的 `<keep-alive :include="[WebRoute.INDEX]">` 白名单里，切到详情页时组件只挂起、不卸载，但 DOM 会被移出文档；`ResizeObserver` 随后按脱离文档的元素量到 `0` 并写入 `--filter-sheet-h: 0px`。详情页自身没有筛选栏，却继承了这个 `0px`，移动端 `FloatingTools` 的 `bottom` 从默认档位（`56 + 5 + 61 + 12 = 134px`）掉到 `73px`，正好与 `bottom: 68px`、高 42px 的「全部关闭」重叠。

## 修改

- `web/src/components/index/IndexFilterBar.vue`：
  - 拆出 `publishSheetHeight()` / `startSheetPublish()` / `stopSheetPublish()`；
  - `onMounted`、`onActivated` 时观察并发布实测高度；`onDeactivated`、`onBeforeUnmount` 时断开观察并 `removeProperty('--filter-sheet-h')`。首页挂起后其他页面不再继承这个首页专属变量，回到首页时由 `onActivated` 重新测量发布。
- `web/src/views/[seriesId]/[name].vue` 移动端 `.collapse-all`：`right` 从 `12px` 改为 `16px`，与 `FloatingTools` 移动端的 `right: 16px` 同一竖列对齐；两者垂直错开（全部关闭占 `bottom: 56 + 12px` 起 42px，回到顶部占 `bottom: 134px` 起 42px，间隔 24px）。
- `web/src/App.vue`：把视图 key 的说明注释移到 `<router-view>` 外层（`<keep-alive>` 的直接子节点只能是唯一组件，注释节点会导致 Vite 编译器报 `<KeepAlive> expects exactly one child component`）。

## 验证

- `pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs` 通过。
- 启动本地 dev（web 3021 / api 3020），用 Edge + playwright-core 在 390×844 触屏视口实测：
  - 进入系列详情页并滚动 700px，同时出现 `.action-top` 与 `.collapse-all`；
  - `--filter-sheet-h` 在详情页为空串；`.action-top` 矩形 `top: 668 / bottom: 710`，`.collapse-all` `top: 734 / bottom: 776`，`left/right` 均为 `332–374`，无重叠（24px 间隔）；
  - 同一次实测顺带验证详情页返回刷新：详情 A（《和没有信徒的女神大人一起攻略异世界》）→ 搜索「的」→ 详情 B（《乱世千金倪亚‧利斯顿…》）→ 物理后退回到详情 A，标题与地址均恢复为 A；控制台无错误。
- 真实安卓壳内未验证（按项目约定不做 adb / 模拟器验证）。

## 关联文档

- `web/AGENTS.md`、`docs/modules/web/index-filter.md`、`docs/modules/web/create-entry.md`
