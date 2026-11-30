# 播放器状态、命令与模块边界

> 结论型文档：描述当前有效的分层、数据流和约束。变更过程见 `docs/changes/web/`。

## 目标

播放器不再把偏好、媒体会话、播放进度、字幕、UI 和最近观看混在一个 400 行的 store 里。状态按**生命周期**归属模块，`stores/player.ts` 只做组装和时序编排；跨组件动作收敛到**命令层**；浏览器 API 收敛到**平台适配层**，为 Electron 与安卓 WebView 预留替换点。

## 目录

```text
web/src/player/
├── state/              # 状态切片，按生命周期归属
│   ├── capabilities.ts # HLS / 原生 HLS 能力探测
│   ├── preferences.ts  # 音量、倍速、自动连播、字幕开关（应用级）
│   ├── session.ts      # 媒体身份、标题、路径、最近观看（会话级）
│   ├── playback.ts     # 播放意图、时间、时长、缓冲、加载、预览图可用（源级）
│   ├── subtitles.ts    # 轨道列表、可用状态、季级选中项
│   └── ui.ts           # 控制器显隐、音量拖拽、全屏标记
├── playlist.ts         # 扁平列表、分组、前后集判断（纯函数）
├── commands.ts         # 命令层：换集、自动连播、seekBy、截图、全屏
├── platform/           # 平台适配（浏览器 API 唯一出口）
│   ├── index.ts        # `playerPlatform` = { fullscreen, clipboard, lifecycle }
│   ├── fullscreen.ts   # 全屏：标准 API + WebKit 前缀回退、变化订阅
│   ├── clipboard.ts    # 剪贴板：截图写入与能力判定
│   └── lifecycle.ts    # 页面可见性（后台暂停）与屏幕常亮
└── transport/
    ├── html5.ts        # HTML5 传输层：hls 实例、切源、字幕轨道、截图、预览图句柄
    └── source.ts       # 源版本快照，过滤旧源回调（纯逻辑）

web/src/video/
├── components/         # VideoCore / VideoPlayer / VideoController / VideoTimeline …
├── hooks/              # useHlsImagePreview / useTimelinePreview / useVideoMaskGesture / usePlayerKeyboard
├── gesture.ts          # 遮罩手势的轴向判定与位移换算（纯函数）
├── timeline.ts         # 时间轴横坐标换算（纯函数）
└── common.scss         # 控制器共用 mixin
```

`web/src/stores/player.ts` 只负责：

- 创建各状态模块并注入 `getScope()`；
- `initialize()` 并行恢复偏好与最近系列；
- `setVideo()` / `reset()` 的顺序与版本号校验；
- 按功能分组返回字段，读与写相邻排列。

## 命令层

`player/commands.ts` 是唯一允许“跨状态模块”动作的地方，组件不互相持有 ref：

| 命令                                    | 作用                           | 依赖                           |
| --------------------------------------- | ------------------------------ | ------------------------------ |
| `prev()` / `next()` / `switchEpisode()` | 按播放列表换集                 | store + playlist               |
| `autoNext()`                            | 播放结束时的连播，返回是否切集 | 自动连播偏好 + 可前进判断      |
| `seekBy()` / `backToStart()`            | 跳转，保持播放状态不变         | store                          |
| `shot()`                                | 截图                           | 媒体层注册的 driver            |
| `toggleFullscreen()`                    | 全屏切换                       | `platform/fullscreen` + 根节点 |

播放列表与媒体能力通过模块级注册表注入：`VideoCore` 绑定 `PLAYER_PLAYLIST`、`setFullscreenTarget()`；`VideoPlayer` 在挂载时 `registerPlayerDriver({ shot, getPreviewImage })`，卸载时注销。因此命令层不依赖组件树，也不持有会被回收的实例。

`canPrev` / `canNext` 由命令层按 playlist 与当前集派生，组件只读取；不再有 `canPlayNextEpisode` 这类需要子组件回写 store 的镜像状态。

## 传输层

`player/transport/html5.ts` 是「URL → 可播放媒体源」的边界，只做五件事：

| 能力                                                  | 说明                                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `invalidate()` / `load(path)` / `clear()`             | 切源与停止；`load` 解析 master m3u8 并选择 hls 或原生路径                 |
| `applySubtitleTrack()` / `readNativeSubtitleTracks()` | 字幕轨道应用与读取                                                        |
| `shot()`                                              | 截图到剪贴板，失败抛出，提示文案由组件决定                                |
| `getHls()`                                            | 仅供预览图播放器取 hls 实例                                               |
| 回调                                                  | `onError` / `onPreviewAvailable` / `onSubtitleTracks` / `onBufferChanged` |

`<video>` 元素与 store 的同步（`timeupdate`、`loadedmetadata`、缓冲、加载态、结束检测）仍由 `VideoPlayer` 负责，所以替换传输层不会影响播放状态机。`transport/source.ts` 的 `createSourceTracker()` 负责版本过滤：切源开始时先 `invalidate()`，旧源的 `ERROR`、`MANIFEST_LOADED`、字幕更新回调立即失效，避免把上一集的数据写到当前源。

接入安卓原生播放器时实现同一 `MediaTransport` 即可：`load` 调原生准备，回调把播放状态推回，`shot` / `getHls` 按能力返回或省略。

## 生命周期

| 模块         | 何时创建         | 何时清空               | 是否持久化              |
| ------------ | ---------------- | ---------------------- | ----------------------- |
| capabilities | store 创建       | 不随播放器关闭清理     | 否                      |
| preferences  | store 创建       | 不清理                 | 是（settings 表）       |
| session      | store 创建       | 关闭播放器/退出详情    | 最近观看写 series 层    |
| playback     | store 创建       | 切源、关闭播放器       | 当前集进度写 episode 层 |
| subtitles    | store 创建       | 关闭播放器清轨道列表   | 季级选中项写 season 层  |
| ui           | store 创建       | 关闭播放器收起控制器   | 否                      |
| playlist     | `VideoCore` 绑定 | `VideoCore` 卸载时解绑 | 否                      |

## 数据流

1. 详情页组装 `PLAYER_PLAYLIST`（`createPlaylist()` 的扁平结果）并 provide。
2. `VideoCore` 把列表绑定到命令层；`VideoEpisodes` 只负责分组渲染，切集调用 `switchEpisode()`。
3. 详情页点击某集 → `VideoBox.openAndPlay()` → `playerStore.setVideo()`。
4. `setVideo()` 写媒体身份 → 读取该季字幕轨道 → 标记最近观看 → 重置播放状态 → 恢复该集进度。
5. `VideoPlayer` 监听 `videoPath` 切源，把媒体事件写回 `playback`；播放结束调用 `commands.autoNext()`，没有下一集时退出全屏。
6. 时间轴自己持有 `useTimelinePreview()`，通过 driver 请求预览图，不再向上转发 hover 事件。

`setVideo()` 的异步进度恢复之后必须核对 `videoRequestVersion`，旧请求不能覆盖新切换结果；这个约束在拆分后仍然有效。

## 快捷键

- `keyboard/action.ts` 定义语义动作，`keyboard/config.ts` 只给按键映射，`keyboard/trigger.ts` 负责命中与阻止默认行为。
- `video/hooks/usePlayerKeyboard.ts` 是**唯一注册点**，所有动作都映射到命令层或 store；`VideoCore` 是唯一的全局 `keydown` 入口。
- `bindingMap` 每个动作只保留一个处理函数，因此禁止在多个组件里重复注册同一动作。

## 存储

所有本地数据经 `@/storage` 的 `StorageDatabase` 表接口落盘：默认 IndexedDB，失败回退 localStorage；settings / series_state / season_state / episode_state 四张表由同一份 schema 描述，并可由解析器生成 SQLite DDL。localStorage 不设置过期时间，按已存字符数做容量淘汰，settings 永不淘汰。旧版 `videoInfo` 等键在数据库首次创建时直接清除，不做迁移；主题首帧同步读取是唯一例外。完整规则见 [storage.md](storage.md)。

## 平台层

`player/platform/` 是浏览器 API 的唯一出口，组件与命令层都不直接碰 `document` / `navigator`：

| 领域         | 能力                                                                    | 使用方                                    |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------- |
| `fullscreen` | `isActive` / `isSupported` / `request` / `exit` / `toggle` / `onChange` | `commands.ts`、`VideoCore`、`VideoPlayer` |
| `clipboard`  | `isImageSupported` / `writeImage`                                       | `utils/videoShot.ts`（截图落盘）          |
| `lifecycle`  | `isHidden` / `onHidden` / `onVisible` / `keepAwake`                     | `VideoCore`（后台暂停、播放中常亮）       |

约定：

- 订阅类 API 一律返回取消订阅函数，调用方在 `onBeforeUnmount` 里释放，避免播放器反复开关后监听器堆积。
- 能力缺失（无 `ClipboardItem`、无 `navigator.wakeLock`、无容器全屏）一律静默降级，不打断播放；只有剪贴板写入会抛错，由调用方决定提示文案。
- `keepAwake` 是幂等开关：`true` 申请、`false` 释放，重复调用不重复申请；页面在后台时不申请，`visibilitychange` 回到前台再补。界面切到后台由 `onHidden` 触发暂停，回到前台不自动恢复播放。
- 全屏、刘海、手势条等设备差异属于样式范围，用 `env(safe-area-inset-*)` 处理（标题顶部、控制器底部、关闭按钮右上），普通浏览器取不到值时为 0，不影响现有布局。

## 尚未抽象的部分

- 返回键与移动端 seek 手势还没做：返回键在 Web 上等价于路由后退，需要和 `vue-router` 的 history 状态协同，贸然 `pushState` 会打乱滚动恢复；手势则要先定双击/横向拖动的交互语义。两者接入壳层时再按 `platform/` 的同一入口补齐。
- `VideoPlayer.vue` 仍持有 `<video>` 元素与播放意图，`play()/pause()/seek()` 直接在组件内调用。若原生播放器要接管这些动作，再把它们移到 `MediaTransport`；当前这么做的收益是负的（元素事件仍必须在组件侧处理）。
- 当前仍是单个全局 Pinia store；多播放实例不是目标。若未来需要小窗/画中画，再改成实例级 controller。

## 约束

- `stores/player.ts` 与 `player/state/preferences.ts` 会被应用入口引用，禁止直接或间接引入 `hls.js`；能力探测使用 `@/utils/hls-support`。
- 播放器组件不 import `Series`/`Season`/`Episode` 或详情页 API。
- 新增状态先按生命周期选模块，不要继续堆回门面文件；跨模块动作先看 `commands.ts` 是否已有入口。
- `player/` 内的相对导入只允许同目录（`./playlist`）；跨目录一律用 `@/` 别名。
