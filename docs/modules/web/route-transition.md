# 移动端路由切换滑动过渡

移动端（`deviceStore.isMobile`，与 CSS `device.mobile` 同一断点）在页面之间切换时给视图加原生方向的滑动过渡；底部标签之间、桌面与减少动效模式不播放。判定只在 `web/src/router/transition.ts`，DOM 与样式在 `web/src/App.vue`。

## 何时过渡

`resolveRouteTransitionName({ from, to, position, previousPosition, isMobile, reducedMotion })` 返回 `''`（不动）、`route-forward`（前进）或 `route-back`（返回）：

1. `!isMobile || reducedMotion` → `''`。
2. 初始导航或来源/目标没有 `matched` 记录 → `''`。
3. 来源与目标都是底部标签路由（`TAB_ROUTE_NAMES`：`INDEX` / `COLLECT` / `HISTORY` / `SETTING`；`isTabRoute()` 额外把 `/setting` 与 `/setting/*` 按设置标签识别）→ `''`。设置页是嵌套路由，其子页切换发生在 `Setting` 的 `<router-view>` 内，顶层视图不换，不会触发。
4. `position` 与 `previousPosition` 都是有限数字时，`position < previousPosition` 判返回；数字缺失按前进处理（`position` 缺失仍能保持搜索 `replace` 开详情等路径有动画）。
5. 前进且 `position === previousPosition` 且目标是标签路由 → `''`：TabBar 用 `replace` 从详情/搜索跳到标签时位置序号不变，不能把它当前进滑过去（设置子路由同属标签）。搜索页 `replace` 打开详情时目标不是标签，仍按前进滑动。

方向只负责选过渡，不参与路由守卫；播放器打开时详情页的 `onBeforeRouteLeave` 仍会关闭播放器并取消导航，不会触发滑动。

## App.vue 中的 DOM 与样式

- `<Transition :name="routeTransitionName" :css="!!routeTransitionName">` 包住 `<keep-alive :include="[WebRoute.INDEX]">` 与带 `viewKeyOf()` key 的 `<component :is="Component">`。`routeTransitionName` 由 `router.afterEach` 根据导航完成后的 `history.state.position` 与上一次记录（`lastHistoryPosition`）更新；失败导航直接跳过。
- 页面组件必须是**单元素根**。多根（Fragment）会让 Vue 报 `Component inside <Transition> renders non-element root node that cannot be animated` 并让进入/离开类名加不上，表现为前进或返回完全没动画。
- 过渡期间根元素带 `transform`（以及 `will-change: transform`），会建立 `position: fixed` 后代的包含块。挂视口的浮层（详情页折叠按钮、两页的 `VideoBox`）必须放在根元素内部的 `<Teleport to="body">` 里：既保持组件单根，又让 fixed 相对浏览器视口定位、留在页面过渡层级之外。详情页离场时折叠按钮加 `is-leaving` 快速淡出，避免页面滑走后停在视口右下角。
- **离场页固定**：`@before-leave` 的 `onRouteBeforeLeave(el)` 仅在 `routeTransitionName` 非空时执行，把旧页面根 inline 设为 `position: fixed; top/left/width/height` = `getBoundingClientRect()`、`margin: 0`、`box-sizing: border-box`。新页面立即接管文档流，`scrollGuard` 再把滚动容器定位到新页起始位置；旧页若不固定会被撑高容器或跟着滚回顶部。`@after-leave` 与 `@leave-cancelled` 调用 `onRouteAfterLeave(el)` 清掉 `ROUTE_LEAVE_INLINE_PROPERTIES`（keep-alive 的首页之后还会重新激活）。
- `.main-scroll > .el-scrollbar__wrap` 设 `overflow-x: hidden`，滑动时不出现横向滚动条或可被拖走。
- 过渡类（`App.vue` scoped）：进入/离开 0.26s `transform` 过渡；`route-forward-enter-active` / `route-back-leave-active` 为覆盖页（`z-index: 2`，背景用 `var(--theme-bg)` + `background-attachment: fixed` 遮住下层页面并保持主题一致），`route-forward-leave-active` / `route-back-enter-active` 为下层（`z-index: 1`）；`route-forward-enter-from` / `route-back-leave-to` 从 `translate3d(100%, 0, 0)` 开始/结束，`route-forward-leave-to` / `route-back-enter-from` 位移 `translate3d(-24%, 0, 0)`；`prefers-reduced-motion` 下 `transition: none`。

## 与滚动恢复、keep-alive 的关系

- 离场页固定位置不写入历史记录；`router/scroll.ts` 仍按 `history.state.position` 记忆首页滚动位置，返回首页后恢复（由 `scrollGuard` 的 `await nextTick()` 与逐帧重试负责）。首页在 `<keep-alive>` 中，返回时复用原组件与已加载分页。
- `scrollGuard.beforeEach` 保存位置与 `router.afterEach` 的顺序不变：过渡只在 DOM 层位移，不改写滚动状态；从详情返回首页仍恢复离开时滚动值。
- 动画期间旧页 inline 样式由 `onRouteAfterLeave` 清理，失败或被取消的离开（`leave-cancelled`）同样走清理，避免 inline `position: fixed` 残留到下一次激活。

## 验证要点

- 纯判定：`test/web/route-transition.test.ts` 覆盖前进、返回、桌面/减少动效、初始导航、标签间与设置子路由、详情/搜索 `replace` 到标签、搜索 `replace` 开详情、`position` 缺失、`isTabRoute`。
- 浏览器（390×844 移动模拟）验证：首页前进详情时 `detail` 带 `route-forward-enter-active/enter-to`、离场 `index` 为 fixed 且无横向滚动条；返回时两页分别带 `route-back-*` 并按 transform 渐进；标签切换无 `route-*` 类；无 Vue 多根告警；详情页折叠按钮与 `VideoBox` 位于 `body` 下的 Teleport 中且 fixed 相对视口；返回后首页 keep-alive 保留卡片并恢复滚动位置。
