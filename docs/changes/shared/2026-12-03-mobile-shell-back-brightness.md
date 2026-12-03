# 移动端壳交互：退出全屏看得见顶部栏、物理返回分两级、左半屏调亮度

- 日期：2026-12-03
- 模块：shared
- 类型：优化
- 涉及模块：web（详情页浮层、路由、手势）、android（返回键、亮度桥）

## 背景

1. 移动端从全屏退回小窗后，顶部搜索框不见了。根因不是全屏，而是 `ce1a00e` 把手机上的
   `.video-box` 遮罩改成纯黑并铺满整屏，而 header 是 `position: fixed`——只要播放器打开，
   顶部栏就整块被盖住，全屏退回来时才被注意到。
2. 安卓物理返回按浏览器历史栈走：底部标签切换也进历史，返回键会在标签之间来回退，最后直接关掉应用，
   既没有提示也回不到「预期的上一页」。
3. 全屏手势只有音量，缺 B 站那套「左半屏亮、右半屏音」。

## 1. 播放器给顶部栏让位

`.video-box` 在 `device.mobile` 下加 `top: $mobile-header-height + safe-area`，遮罩仍是纯黑
（16:9 上下各留近 300px，半透明会透出详情页，看着像播放器没打开）。header 因此始终可用。

## 2. 物理返回：页面先决，壳兜底

- 页面注册 `window.__APP_HANDLE_BACK__`（`web/src/native/back.ts`）：`history.state.back` 有值才
  `router.back()` 并返回 `true`；
- 壳（`MainActivity.dispatchBack()`）先 `evaluateJavascript` 问页面，`true` 就什么都不做；
  否则保留 `webView.canGoBack()` 作为旧页面的兜底；再否则进入「再按一次退出」（2 秒窗口 + Toast）。
- 底部标签改用 `router-link replace`：标签之间是平级切换，不产生历史。于是停在标签页时
  `state.back` 为空，返回直接走退出提示。

嵌套路由（详情页 → 首页）仍然是页面自己退；播放器打开时 `onBeforeRouteLeave` 先关播放器，
第二次返回才回首页。

## 3. 左半屏亮度（B 站式）

- 壳新增桥方法：`getBrightness()` 返回 `{ ok, value }`（没被页面改过时取系统亮度，避免第一次滑动把画面压黑）、
  `setBrightness(v)` 改当前窗口的 `screenBrightness`，负数交还系统（`BRIGHTNESS_OVERRIDE_NONE`）。
  只改窗口、不写系统设置，不需要权限。
- 页面侧 `player/platform/brightness.ts` 封装桥调用；`useVideoMaskGesture` 把纵向手势改成
  `onVerticalStep(side, direction, count)`，`side` 在按下时按 `startX` 定死；`VideoCore` 里
  左半屏走亮度（一格 5%），右半屏维持音量（一格 10%）。
- 浏览器没有亮度能力：`supported()` 为 false，左半屏直接退回音量。改过亮度后播放器卸载时
  `apply(-1)` 交还系统，不会把整机亮度留在我们设的值上。
- 音量与亮度共用同一块居中气泡（图标 + 百分比），不再各写一套。

## 涉及文件

| 文件                                               | 改动                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| `web/src/components/detail/VideoBox.vue`           | 移动端浮层让开顶部栏                                              |
| `web/src/components/sidebar/TabBar.vue`            | 标签切换 `replace`                                                |
| `web/src/native/back.ts`                           | 新增：物理返回处理注册                                            |
| `web/src/native/bridge.ts`                         | 桥类型：`getBrightness` / `setBrightness` / `__APP_HANDLE_BACK__` |
| `web/src/main.ts`                                  | 安装返回处理                                                      |
| `web/src/player/platform/{brightness.ts,index.ts}` | 亮度平台封装                                                      |
| `web/src/video/hooks/useVideoMaskGesture.ts`       | 纵向按半屏分流                                                    |
| `web/src/video/components/VideoCore.vue`           | 亮度步进、共用气泡、卸载还原                                      |
| `android/.../MainActivity.kt`                      | 返回分级 + 亮度读写                                               |
| `android/.../NativeBridge.kt`                      | 两个新桥方法                                                      |
| `android/README.md`、`web/AGENTS.md`               | 契约与规则                                                        |
| `test/web/native-back.test.ts`                     | 返回分配规则 3 例                                                 |

## 行为变化与兼容性

- 手机：播放器打开时顶部栏（搜索）仍可见；全屏退出后回到同一形态。
- 返回：详情页 → 首页；标签页 → 第一次 Toast「再按一次退出」，第二次关闭应用。
- 全屏纵向滑动：左侧改亮度（气泡显示百分比）、右侧改音量；桌面滚轮仍只调音量。
- 桌面端不受影响：没有壳就不注册返回处理，亮度能力不存在时左半屏退回音量。

## 验证

- `pnpm --filter web type-check`、`pnpm exec vitest run`（84 文件 / 773 用例，含新增 3 例）通过。
- `pnpm run build:android` —— `BUILD SUCCESSFUL`，`dist/server/download/本地动画.apk`（212 KB）。
- Edge + playwright-core（注入假桥）：左滑亮度 `0.8 → 1.0`，气泡显示 `100%`；右滑不改亮度；
  顶部栏 `elementFromPoint(200,24)` 命中搜索框；`__APP_HANDLE_BACK__()` 在首页/标签页返回 false、
  详情页返回 true 并回退到 `/`。
- **未验证**：真机上返回键与亮度的实际手感、系统亮度读数的取值——按约定不在模拟器上跑。

## 关联文档

- `web/AGENTS.md`（详情页浮层、手势、物理返回条目）、`android/README.md`（桥契约）
