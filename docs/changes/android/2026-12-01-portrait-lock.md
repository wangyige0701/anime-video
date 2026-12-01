# 安卓壳锁定竖屏，退出全屏恢复竖屏

- 日期：2026-12-01
- 模块：android
- 类型：修复

## 背景

在 MuMu 模拟器里打开壳，`ConnectActivity` 整个界面被转了 90°：文字竖排、按钮横躺，MuMu 的窗口是竖的（574×1063），画面却是横的。

根因是模拟器的虚拟显示处于旋转 90° 状态（`dumpsys input` 的 `SurfaceOrientation: 1`，`dumpsys window displays` 里 `mBounds=Rect(0,0 - 1600,900)`、`mRotation=ROTATION_90`），而 `AndroidManifest.xml` 里两个 Activity **都没有声明 `android:screenOrientation`**，于是跟随设备走成横向；MuMu 把 1600×900 的横画面塞进竖窗口，看起来就是躺倒的。

这不是模拟器特有的问题：平板横置、部分国产系统的“自动旋转”都会让这个壳用横向排版。而壳的页面是按手机竖屏设计的（窄屏底部标签栏、竖屏播放器控制栏都在 `max-width: 768px` 之下），横向打开反而会落到桌面版布局。

## 目标与取舍

**两个 Activity 都锁 `portrait`，播放器全屏单独放开横屏**。

考虑过让 `MainActivity` 保持 `fullSensor` 由用户旋转，但这会让网页在横屏下命中桌面断点（横屏手机宽 800+，超过 768），出现侧边浮动导航挤占内容的情况——壳的目标是“手机看片”，竖屏是常态。

全屏横屏的路径已经存在：`onShowCustomView` 里 `requestedOrientation = SENSOR_LANDSCAPE`，运行时设置会覆盖清单里的锁。

`exitFullscreen` 原来恢复成 `SCREEN_ORIENTATION_UNSPECIFIED`，交还给传感器；在横置设备上退出全屏会立刻又躺回去。改为显式恢复 `PORTRAIT`，与清单一致。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `android/app/src/main/AndroidManifest.xml` | 两个 Activity 增加 `android:screenOrientation="portrait"` | 壳是手机竖屏应用 |
| `android/app/src/main/java/com/animevideo/shell/MainActivity.kt` | `exitFullscreen` 恢复 `PORTRAIT` 而不是 `UNSPECIFIED` | 退出全屏后在横置设备上不回到横向 |

## 实现要点

- 只加清单声明，没有改 `configChanges`：两个 Activity 已经声明了 `orientation|screenSize`，锁定方向后旋转事件不会重建 Activity，WebView 状态不丢。
- 全屏仍是 `SENSOR_LANDSCAPE`，允许左右两个横向；退出固定回竖屏，不依赖设备当前姿态。
- 连接页（`ConnectActivity`）是纯表单，横屏没有任何收益，直接锁竖屏。

## 行为变化与兼容性

- 竖屏设备：表现不变。
- 横置设备 / 横屏模拟器：界面不再躺倒，窗口变为 900×1600 竖屏（实测 `Frames: frame=[0,0][900,1600]`，修复前是 `[0,0][1600,900]`）。
- 播放器全屏：仍然是横屏，退出后回到竖屏，不再跟随传感器。

## 验证

- `./gradlew :app:assembleDebug`（`JAVA_HOME=D:\Program Files\Android\jdks`、`GRADLE_USER_HOME=D:\DevTools\gradle-home`）BUILD SUCCESSFUL。
- `adb -s emulator-5556 install -r app-debug.apk` 成功，重启后 `dumpsys window windows` 里连接页窗口为 `[0,0][900,1600]` 竖屏，修复前为 `[0,0][1600,900]`。
- **未能截图核对**：MuMu 该虚拟显示的 `screencap` 输出全黑（`-d` 参数按 SurfaceFlinger 物理显示 id 也不行），实际观感需在 MuMu 窗口里目视确认。
- 播放器全屏横屏 / 退出回竖屏未验证（需要真正播放一段视频，当前没有跑通配对）。

## 关联文档

- `docs/changes/android/2026-12-01-shell.md`
- `AGENTS.md`「android」段落
