# 竖屏遮罩铺满 + 状态栏跟随主题

日期：2026-12-03
模块：web / shared

## 背景

1. 上一轮为了解决「退出全屏后看不到搜索框」，把移动端播放器浮层整体下移了一个顶部栏高度，
   结果播放器打开时页面上方永远露出一条搜索框，画面上下黑边不对称。
2. 安卓壳把状态栏写死成 `@color/shell_background`（`#111214`），页面是有主题色的紫/蓝/青/粉/橙，
   顶部出现一条与页面不搭的深灰。

## 改动

### 1. 竖屏遮罩恢复铺满

`VideoBox.vue` 的 `device.mobile` 分支去掉 `top`，遮罩回到 `inset: 0`：

- 播放器打开时它就是这一屏的全部内容，不再在顶部留一条 header。
- 标题行与控制栏各自的 `env(safe-area-inset-top)` 继续负责避让刘海，不靠遮罩整体下移。
- 关闭播放器后 header 立即可见（实测 `elementFromPoint(196, 20)` 命中搜索输入框）。

### 2. 状态栏底色跟随主题

- `themes.scss` 每个配色新增 `--statusbar-bg`：`color.mix(#000, $color, 10%)`，
  即页面顶部渐变（两侧 5% 黑、正中 18% 黑）的中间值。页面背景是渐变，状态栏只能给纯色。
- `web/src/native/systemBars.ts`：
    - `parseCssColor()` 把 `getComputedStyle` 读到的颜色规范成 `#rrggbb`。
      **dart-sass 现在把 `color.mix()` 输出成 `rgb(43.41% 34.24% 90%)`**，
      原生 `Color.parseColor` 只认十六进制，不转换桥会一直报「无法解析」。
    - `installSystemBars()` 在 `app.mount()` 之后同步一次，并 `watch` 主题变化重推。
      放在 mount 之后是因为主题 class 由 `App.vue` 的 setup 挂到根节点。
    - 浏览器、旧壳（没有 `setStatusBarColor`）静默跳过。
- 桥 `setStatusBarColor(color)`：`MainActivity` 解析颜色后写 `window.statusBarColor`，
  图标明暗按 `Color.luminance()` 自己判断（五套配色亮度都在 0.16 左右，实际是白图标）。
  颜色缓存在 `pageStatusBarColor`，`showSystemBars()`（退出全屏）时重放一次，
  避免个别 ROM 在系统栏重新出现时把颜色重置。
- Android 15（API 35）起 targetSdk 35 的应用被强制 edge-to-edge，`statusBarColor` 与
  `setDecorFitsSystemWindows` 都会失效。主题里用 `windowOptOutEdgeToEdgeEnforcement`
  退出这套强制（见 `2026-12-03-exit-fullscreen-restore-insets.md`），颜色才继续有效。

## 验证

- `pnpm exec vitest run`：86 文件 / 789 用例通过（新增 `web/test/native-system-bars.test.ts` 13 例）。
- `pnpm --filter web type-check`、`pnpm --filter web build` 通过。
- `pnpm run build:android`：BUILD SUCCESSFUL，APK 213 KB。
- Edge 393×851 触屏：打开播放器 `.video-box` rect `top: 0 / height: 851`，
  `elementFromPoint(196, 20)` 命中 `.video-box`；关闭播放器后命中 `INPUT.el-input__inner`。
- 假桥实测：首屏推送 `#6f57e6`，与页面顶部紫色一致；五个配色各自有独立取值。
- 桌面 1440×900 回归：播放图标 96px、音量悬停展开、轨道 4px 均未变。

## 未验证

真机状态栏观感（颜色是否与页面接缝自然、图标是否清晰）需要装一次 APK 确认；
模拟器按约定不跑。
