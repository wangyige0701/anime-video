# 安卓 WebView 的「默认播放按钮占位图」：给 video 一张透明 poster

## 现象

安卓壳里打开播放器，加载期间画面上有一个**很大的播放按钮**——它不是页面画的，也不是项目里的加载动画，而是 **Android WebView 给没有 `poster` 的 `<video>` 自带的默认占位图**。它和播放器自己的加载动画（`VideoPlayer.vue` 里那 7 个流动圆点）叠在一起，看起来像「加载时多出来一个播放图标」。

页面里的加载状态从来没有第二个图标：

```html
<video class="video-target" playsinline preload="metadata"></video>
<div v-if="playerStore.isLoading" class="video-loading"><!-- 唯一自定义加载图标 --></div>
```

## 改法（页面 + 壳各一道，互不依赖）

1. **页面**：给 `<video>` 一个 1×1 的**透明 PNG** 当 `poster`。

    ```html
    <video :poster="TRANSPARENT_POSTER" playsinline preload="metadata"></video>
    ```

    `poster=""` 会被浏览器当成没设、直接忽略，必须给一张真正透明的图。透明 poster 等于「有占位图但什么也看不见」，WebView 就不再画默认播放按钮；首帧到达后 poster 自动让位，行为与改动前一致。

2. **原生壳**：`ShellChromeClient` 重写 `getDefaultVideoPoster()` 返回 1×1 透明位图，等于全局关掉 WebView 这条默认占位图，任何没写 poster 的 `<video>` 都不再被画。

两道都做是因为它们覆盖的失效场景不同：页面更新了但用户还没更新壳 → 靠 1；壳更新了但页面是旧缓存 → 靠 2。

## 影响面

- 没有新增任何图标、组件或样式，加载态仍然只有原来的 `PlayerLoading`；
- 桌面浏览器本来就不画这个占位图，加透明 poster 后视觉不变（实测播放器打开后仍是黑底 + 圆点加载动画，`video` 上 `poster` 为透明 data URI）；
- `controls` 依旧不设置，播放控制完全由页面自己的控制栏负责。

## 验证

- 桌面 Edge：打开任意剧集，`video.video-target` 的 `poster` 为 `data:image/png;base64,…`，加载中只显示 `player-loading` 圆点，控制台无报错；
- 安卓：`gradlew assembleDebug` **BUILD SUCCESSFUL**（Kotlin 编译通过，产物 `本地动画-debug.apk`）；
- 真机未验证（模拟器已按要求关闭）：WebView 的默认占位图只在壳里出现，桌面浏览器无法复现，需在手机上确认一眼。
