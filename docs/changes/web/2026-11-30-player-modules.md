# 播放器状态按生命周期拆分并抽离播放列表

- 日期：2026-11-30
- 模块：web
- 类型：重构
- 涉及模块：web

## 背景

`stores/player.ts` 396 行里混了七类状态：播放能力探测、音量/连播/字幕偏好、媒体身份、播放进度、字幕轨道、控制器 UI、最近观看。它们的生命周期完全不同：偏好跨路由常驻，媒体身份随播放器关闭清空，进度随媒体源切换重置。13 个文件、144 处引用都直接依赖这一个 store，继续加状态会让时序和副作用更难追踪。

同时 `VideoEpisodes.vue` 通过 `inject(DETAIL_SERIES_DATA)` 直接读取 `Series`，并在 `canNext` 的 computed 求值期间写 `playerStore.setCanPlayNextEpisode()`，把渲染期副作用和详情页数据层耦合带进了播放器。

## 目标与取舍

- 按生命周期拆成 `web/src/player/` 下的模块，`stores/player.ts` 仅做组装和 `setVideo()` / `reset()` 时序，**对外 API 不变**，避免一次性改动 13 个调用点。
- 没有拆成多个 Pinia store：`setVideo()` 需要同时改身份、字幕、最近观看和播放状态，多 store 没有事务边界，写入顺序会变成隐式契约；内部用普通 composable，后续需要多实例时可直接实例化。
- 播放列表抽成纯数据结构，由详情页 `provide(PLAYER_PLAYLIST)`，播放器不再依赖 `Series`/`Season`/`Episode`。合并系列的成员季在详情页拼接后摊平，播放器不需要理解合并关系。
- 媒体传输与平台 API（`<video>`、hls.js、Fullscreen、剪贴板）本次不抽：改动面大、竞态多，先稳定状态分层和播放列表边界，下一阶段再抽 `MediaTransport` / `PlatformAdapter`。

## 涉及文件

| 文件                                                                                      | 改动                                     | 原因                                                     |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------- |
| `web/src/player/capabilities.ts`                                                          | 新增能力探测                             | 把临时 video 探测从 store 顶层移出，非浏览器环境安全返回 |
| `web/src/player/preferences.ts`                                                           | 新增偏好模块                             | 音量/倍速/连播/字幕开关跨路由常驻                        |
| `web/src/player/session.ts`                                                               | 新增会话模块                             | 媒体身份、标题、路径、最近观看记录                       |
| `web/src/player/playback.ts`                                                              | 新增播放模块                             | 时间/时长/缓冲/加载/播放意图                             |
| `web/src/player/subtitles.ts`                                                             | 新增字幕模块                             | 轨道列表、可用状态、季级选中项                           |
| `web/src/player/ui.ts`                                                                    | 新增 UI 模块                             | 控制器显隐、音量拖拽、全屏标记                           |
| `web/src/player/playlist.ts`                                                              | 新增纯函数播放列表                       | 摊平、分组、当前索引、前后集判断                         |
| `web/src/stores/player.ts`                                                                | 改为门面组装                             | 保持原 API，集中 `setVideo()` / `reset()` 时序           |
| `web/src/views/[seriesId]/[name].vue`                                                     | provide `PLAYER_PLAYLIST`                | 详情页负责合并季的最终顺序                               |
| `web/src/video/VideoEpisodes.vue`                                                         | 改用播放列表；`canNext` 副作用改为 watch | 去掉详情页领域依赖与渲染期写 store                       |
| `web/src/config/symbol.ts`                                                                | 新增 `PLAYER_PLAYLIST`                   | 播放器与详情页之间的稳定契约                             |
| `test/web/{player-playlist,player-capabilities}.test.ts`、`web/test/player/store.test.ts` | 16 条用例                                | 覆盖纯函数边界、能力探测与门面装配                       |
| `web/AGENTS.md`、`docs/modules/web/player-architecture.md`、`AGENTS.md`                   | 同步模块边界与测试目录                   | 记录当前有效结论                                         |

## 实现要点

- `setVideo()` 顺序保持：写媒体身份 → 读该季字幕轨道 → 标记最近观看 → 暂停并重置时长 → 恢复进度；异步恢复后继续用 `videoRequestVersion` 防止旧请求覆盖新切换。
- `markPlayed()` 只依赖已写入的 series/season/episode，写入仍是 fire-and-forget，不阻塞播放。
- `reset()` 按原顺序清空播放、会话、UI 与字幕列表，保留音量、倍速、自动连播、字幕开关和 `subtitleTrackId`。
- `VideoEpisodes` 的 `canNext` 改为 `watch(..., { immediate: true })` 同步 store，列表、当前索引、前后集都由 `playlist.ts` 的纯函数计算。
- 详情页的 `PLAYER_PLAYLIST` 使用拼接后的 `seasons`，主系列 ID/标题与原有 `play()` 构造的 `VideoPlayData` 一致。

## 行为变化与兼容性

- `usePlayerStore()` 的字段名、方法名与返回结构保持不变；详情页、设置页、播放器组件无需改动调用方式。
- 播放器内选集、上一集/下一集、自动连播、最后一集退出全屏、最近观看标注均沿用原逻辑。
- 播放列表只承载播放所需字段，不再把领域实例带进播放器；标题、路径变化需要重新构建 playlist（详情页数据刷新时 computed 会自动重算）。
- 仍未抽离 `MediaTransport` / `PlatformAdapter`，桌面与安卓壳的传输替换点见模块文档。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：56 个测试文件、554 条用例全部通过（新增 playlist 8 条、capabilities 4 条、store 门面 4 条）。
- 手工验证项（未启动本地服务）：
    1. 详情页点击任意集播放，标题/路径/进度正常；
    2. 播放器内选集切到其它季，自动连播与上一集/下一集边界正确；
    3. 关闭播放器再进入，最近观看标注与进度恢复；
    4. 合并系列中播放成员季，选集列表与前后集顺序与详情页一致；
    5. 最后一集播完且关闭连播时退出全屏。

## 关联文档

- `docs/modules/web/player-architecture.md`
- `web/AGENTS.md`「播放器现有架构」「Player Store 功能」
- `AGENTS.md`「测试用例要求」
