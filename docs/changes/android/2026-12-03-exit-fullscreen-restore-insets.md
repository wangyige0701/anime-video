# 退出全屏后恢复系统栏布局（页面顶栏不再被状态栏压住）

日期：2026-12-03
模块：android

## 问题

手机上进入过一次全屏播放、再退出全屏并关闭播放器后，详情页顶部的搜索栏整条被安卓状态栏压住。

## 根因

`hideSystemBars()` 进入全屏时调了 `WindowCompat.setDecorFitsSystemWindows(window, false)`，
让画面铺到状态栏与刘海下面；但 `showSystemBars()` 只把系统栏 `show()` 回来，**没有把布局交还给系统栏**。

结果是一进全屏，整个应用就永久停在 edge-to-edge：

- WebView 铺到状态栏下面，页面顶栏从 y=0 开始；
- 页面的 `env(safe-area-inset-top)` 在这台设备的 WebView 上返回 0（没有可用的 inset），
  头部的让位规则全部落空；
- 状态栏是不透明色块，正好压住搜索栏。

上一轮把这个现象误判成「播放器遮罩盖住了顶部栏」，给 `VideoBox` 加了 `top: 顶部栏高度` 去绕，
方向是错的：遮罩与它无关，**真正要修的是退出全屏时没恢复布局**。那个 `top` 已经撤回。

## 改动

### MainActivity.showSystemBars()

```kotlin
WindowCompat.setDecorFitsSystemWindows(window, true)
// API 28+：刘海模式恢复 DEFAULT，内容不再画进刘海区
```

与 `hideSystemBars()` 对称。只 show() 系统栏不会撤销 `decorFits=false`，必须显式恢复。

### 主题：Android 15 退出强制 edge-to-edge

`android/app/src/main/res/values-v35/themes.xml` 新增：

```xml
<style name="Theme.AnimeVideo" parent="Theme.AnimeVideo.Base">
    <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>
</style>
```

Android 15（API 35）起 targetSdk 35 的应用被强制 edge-to-edge，`setDecorFitsSystemWindows(true)`
与 `statusBarColor` 都会被忽略。壳的布局依赖「内容在系统栏内」，所以用这个属性退出强制。

公共属性抽到 `Theme.AnimeVideo.Base`，`values/` 与 `values-v35/` 各自只声明差异，
避免两处主题配置漂移。`Theme.AnimeVideo` 在默认配置下是空 style（完全继承 Base）。

## 影响面

- 全屏播放：`decorFits=false` + 隐藏系统栏不变（进入全屏仍然铺满、横屏、刘海区可用）。
- 退出全屏 / 关闭播放器：内容回到系统栏内，搜索栏完整可见。
- 状态栏底色同步（`setStatusBarColorFromPage`）在 API 35 上也继续有效——正是 opt-out 的前提。

## 验证

- `pnpm run build:android`：BUILD SUCCESSFUL，APK 213 KB。
- `aapt2 dump resources` 确认 `style/Theme.AnimeVideo` 有默认项（size=0，继承 Base）与
  `(v35)` 项（size=1，只有 opt-out 属性）；`style/Theme.AnimeVideo.Base` 带齐五项原属性。

## 未验证

真机上的实际表现需要装 APK 确认。若设备是 Android 16（该 opt-out 属性已被移除），
问题会复发，那时要改成「原生把状态栏高度注入页面」的方案，不能再用主题属性。
