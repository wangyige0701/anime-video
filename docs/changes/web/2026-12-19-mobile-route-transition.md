# 移动端路由切换滑动过渡

- 日期：2026-12-19
- 模块：web
- 类型：功能

## 背景

移动端页面跳转没有方向感：从列表点进详情、返回、搜索跳转都直接替换视图，不像手机原生推进/返回。用户要求除底部几个标签外，列表进详情这类跳转加上滑动动画。

## 目标与取舍

- 前进：新页从右侧滑入盖住旧页，旧页向左让出 24%；返回：旧页向右滑走，新页从左侧 24% 回位。覆盖页加主题不透明底色与 `z-index: 2`，避免下层文字/卡片透出。
- 仅移动端（`deviceStore.isMobile`）与正常动效下播放；桌面、`prefers-reduced-motion` 一律不动。
- **底部标签之间不动画**：首页/收藏/历史/设置（含设置子路由）之间切换，以及从详情/搜索用 TabBar `replace` 跳标签都不滑。其余按 `history.state.position` 增减判方向；搜索页 `replace` 开详情仍按前进（目标不是标签，`position` 不变时默认前进）。
- 判定抽成纯函数 `resolveRouteTransitionName()` 放 `web/src/router/transition.ts`，App 只接线，便于单测覆盖边界。
- 离场页过渡期间固定在切换瞬间的可视位置（`getBoundingClientRect()` 写入 inline fixed），否则新页接管文档流并让 `scrollGuard` 重置滚动后，旧页会跟着滚回顶部或撑高容器。
- 过渡位移的是页面根元素：新增 `transform` 后 `position: fixed` 后代会被困在根元素的包含块里，因此详情页折叠按钮与 `VideoBox` 要 `Teleport` 到 body，季页 `VideoBox` 同样处理；折叠按钮在确认离场时淡出，避免页面滑走后滞留视口。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `web/src/router/transition.ts` | 新增 `isTabRoute()`、`resolveRouteTransitionName()`、`TAB_ROUTE_NAMES` 与前进/返回名称常量 | 方向与例外规则的纯逻辑 |
| `web/src/App.vue` | `<Transition>` 包 `<keep-alive>`；`router.afterEach` 写 `routeTransitionName`；`onRouteBeforeLeave` / `onRouteAfterLeave` 固定与清理离场页；`.route-forward-*` / `.route-back-*` 样式；主滚动 wrap `overflow-x: hidden` | 滑动过渡接线、层级与滚动容器保护 |
| `web/src/views/[seriesId]/[name].vue` | 折叠按钮与 `VideoBox` 移入 `.detail` 根内的 `<Teleport to="body">`；新增 `leaving` 控制折叠按钮离场淡出 | 修复详情页多根导致 Vue 告警与前进动画失效；fixed 浮层不被 transform 包含块困住 |
| `web/src/views/season/[seasonId]/[name].vue` | `VideoBox` 包 `<Teleport to="body">` | 同上，季详情页播放器浮层 |
| `test/web/route-transition.test.ts` | 9 个用例覆盖前进/返回/桌面/减少动效/初始导航/标签与设置子路由/replace 边界/缺 position | 锁定方向与例外规则 |
| `web/AGENTS.md`、`docs/modules/web/route-transition.md`、`docs/changes/INDEX.md` | 同步路由过渡约定与模块细节 | 长期结论与索引 |

## 实现要点

- `App.vue` 在 `router.afterEach`（非 failure）读取 `history.state.position`，与上一次 `lastHistoryPosition` 一起交给纯函数，得到 `''` / `route-forward` / `route-back`；`<Transition :css="!!routeTransitionName">` 在空名时跳过动画但仍保留 `<keep-alive>`。
- `onRouteBeforeLeave` 记录离场根元素 rect 后写入 fixed inline 样式；`@after-leave` 与 `@leave-cancelled` 都清掉这组属性，避免 keep-alive 首页再次激活时残留。
- 详情页 `<Transition name="collapse-all">` 与 `<VideoBox>` 原本是 `.detail` 的兄弟节点，导致组件为 3 根 Fragment：Vue 警告 `Component inside <Transition> renders non-element root node that cannot be animated`，前进时 `detail` 根拿不到 enter 类、动画失效，返回却正常。移入 `.detail` 根内部后单根成立；再各自包 `<Teleport to="body">` 解决 transform 包含块，同时保留 ref、`@hide`、`onBeforeRouteLeave` 的播放器拦截逻辑。
- 折叠按钮 `leaving` 只在该页 `onBeforeRouteLeave` 返回 true（不是关闭播放器并取消导航）时置真，CSS 给 opacity 0.12s 淡出并禁用点击。

## 行为变化与兼容性

- 移动端列表进详情、详情返回、搜索进详情等有方向滑动；从详情/搜索通过底部标签跳转不滑。
- 桌面布局与行为不变；`prefers-reduced-motion: reduce` 下过渡直接跳过，页面仍正常切换。
- 详情页折叠按钮与 `VideoBox` 出现在 `body` 下（Teleport），视觉定位与原来一致，播放器拦截返回、播放/关闭、折叠功能不变；季页 `VideoBox` 同样行为不变。
- 首页 keep-alive 滚动恢复保持：从滚动 500px 的首页进入详情再返回，首页仍保留已加载 12 条并回到 500px。

## 验证

- `pnpm --filter web type-check`、`pnpm --filter web build` 通过；`node scripts/check-vue-tags.mjs`、`node scripts/check-undefined.mjs`、`git diff --check` 通过。
- `pnpm exec vitest run server/test/video.test.ts server/test/episode-scan-priority.test.ts test/web/route-transition.test.ts test/web/scroll-memory.test.ts test/web/view-key.test.ts test/web/device-breakpoint.test.ts`：6 个测试文件 46 项通过，其中 `route-transition.test.ts` 9 项覆盖上述判定。
- Edge + playwright-core 移动端模拟（390×844，Android UA，mock 24 部系列）实测：
  - 首页滚动到 500px 后点击可见卡片进详情：`detail` 带 `route-forward-enter-active route-forward-enter-to` 且 transform 从 `translate3d(100%)` 过渡，`index` 为 fixed 并带 `route-forward-leave-*`；无 Vue 多根告警。
  - 返回：`index` 带 `route-back-enter-active route-back-enter-to` 从 `-24%` 回位，`detail` 为 fixed 并带 `route-back-leave-*` 向右滑出；过渡结束后 inline 固定样式清理，首页保持 12 张卡片、`scrollTop` 恢复为 500。
  - TabBar 切到收藏：`collect` 无 `route-*` 类；无告警。
  - Teleport 浮层：`.collapse-all` 父元素为 `BODY`、`position: fixed`，rect `x332 y734 w42 h42`（视口 390×844 内），`.detail` 根高度变化不影响其位置；点击首集打开 `.video-box` 父元素 `BODY`、fixed、z-index 1000、铺满 390×844，关闭后 `display: none`。
  - 控制台仅 mock 下 SSE MIME 噪声（`EventSource` 非 `text/event-stream`），无应用错误。
- 桌面与减少动效未做真机验证：由纯函数用例与浏览器 `reducedMotion` 支持逻辑覆盖；桌面仅在 `isMobile=false` 用例中断言不返回过渡名。

## 关联文档

- `web/AGENTS.md`（路由与滚动位置、移动端适配）
- `docs/modules/web/route-transition.md`
- `web/src/router/transition.ts`、`web/src/App.vue`
