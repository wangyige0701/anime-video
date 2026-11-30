# 抽离媒体传输层 MediaTransport

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

`VideoPlayer.vue` 515 行里同时装了四件事：hls 实例配置、切源与版本校验、`<video>` 事件 ↔ store 同步、截图与预览图。前两件是「URL → 媒体源」的适配工作，也是安卓 WebView / 原生播放器唯一需要替换的部分；后两件是播放状态机，与宿主无关。混在一起导致换宿主时必须改组件本身。

## 目标与取舍

- 新建 `player/transport/html5.ts`，只负责媒体源：`invalidate()` / `load()` / `clear()`、字幕轨道应用与读取、截图、`getHls()`（供预览图），以及 `onError` / `onPreviewAvailable` / `onSubtitleTracks` / `onBufferChanged` 四个回调。
- `<video>` 事件与 store 的同步、`pendingCurrentTime`、`playRequestVersion`、缓冲 RAF、结束检测全部留在组件：这些是播放状态机，换宿主也要保留同样的语义。
- 没有把 `play()/pause()/seek()` 放进传输层：元素级动作在组件内直接调用更短，且事件处理本来就在组件侧；等原生播放器真正接管时再上移。
- 源版本过滤抽成 `transport/source.ts` 的 `createSourceTracker()`（纯逻辑）：切源开始先 `invalidate()`，旧源的 fatal error、`MANIFEST_LOADED`、字幕更新立即失效。`load()` 内部再 `next()` + `activate()`，规则与组件 `sourceVersion` 一致。
- `hls.js` 仍然只在详情链路：`transport/html5.ts` 只被 `VideoPlayer.vue` 引用，首屏产物不含播放器库。

## 涉及文件

| 文件                                                       | 改动                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `web/src/player/transport/html5.ts`                        | 新增：Hls 实例、切源、字幕、截图、预览图句柄与回调                          |
| `web/src/player/transport/source.ts`                       | 新增：源版本快照与 `isCurrent()` 过滤                                       |
| `web/src/video/components/VideoPlayer.vue`                 | 仅保留元素事件、store 同步、播放意图与结束检测（515 → 约 390 行）           |
| `web/test/player/transport-source.test.ts`                 | 4 条用例：旧源失效、地址不匹配、`clear()` 后不命中、双能力都不支持返回 null |
| `docs/modules/web/player-architecture.md`、`web/AGENTS.md` | 补传输层边界与替换点                                                        |

## 行为变化与兼容性

- 切源、恢复进度、字幕、缓冲、加载态、错误提示、自动连播、最后一集退出全屏、截图全部保持原逻辑。
- 切源开始即 `invalidate()`，比原来更早让旧回调失效（原来是 `loadSource` 时才更新活动版本），不会出现旧集错误提示新集的情况。
- 空地址、地址无法解析两种失败路径仍按原样处理：前者清源并暂停，后者关闭加载态。
- 接口返回值语义：`load()` 返回 false 表示地址无效，组件据此关闭加载态。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：63 个测试文件、584 条用例全部通过（新增传输层 4 条）。
- `pnpm --filter web build` 通过。
- 手工验证项（未启动本地服务）：
    1. 详情页播放、切换剧集、自动连播、最后一集退出全屏；
    2. 拖动进度条后刷新重进，进度恢复；
    3. 字幕选择与切集后保持；
    4. 截图成功与失败提示；
    5. 弱网/源异常时不再出现上一集的错误提示。

## 关联文档

- `docs/modules/web/player-architecture.md`「传输层」
- `web/AGENTS.md`「VideoPlayer 媒体层」
