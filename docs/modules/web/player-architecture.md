# 播放器状态与模块边界

> 结论型文档：描述当前有效的分层、数据流和约束。变更过程见 `docs/changes/web/`。

## 目标

播放器不再把偏好、媒体会话、播放进度、字幕、UI 和最近观看混在一个 400 行的 store 里。状态按**生命周期**归属模块，`stores/player.ts` 只做组装和时序编排，对外仍暴露同一套 `usePlayerStore()` API。

同时为桌面端（后续 Electron 复用页面）和安卓 WebView 预留替换点：媒体传输、平台能力和存储都通过边界隔离，组件不直接依赖具体浏览器 API 的实现细节。

## 目录

```text
web/src/player/
├── capabilities.ts   # HLS / 原生 HLS 能力探测，纯函数 + 临时 video
├── preferences.ts    # 音量、倍速、自动连播、字幕开关（应用级）
├── session.ts        # 媒体身份、标题、路径、最近观看记录（会话级）
├── playback.ts       # 播放意图、时间、时长、缓冲、加载（媒体源级）
├── subtitles.ts      # 轨道列表、可用状态、季级选中项
├── ui.ts             # 控制器显隐、音量拖拽、全屏标记
└── playlist.ts       # 扁平播放列表、分组、前后集判断（纯函数）
```

`web/src/stores/player.ts` 只负责：

- 创建各模块并注入 `getScope()`；
- `initialize()` 并行恢复偏好与最近系列；
- `setVideo()` / `reset()` 的顺序与版本号校验；
- 把模块的 ref 与方法按原字段名返回给组件。

## 生命周期

| 模块         | 何时创建       | 何时清空             | 是否持久化              |
| ------------ | -------------- | -------------------- | ----------------------- |
| capabilities | store 创建     | 不随播放器关闭清理   | 否                      |
| preferences  | store 创建     | 不清理               | 是（全局 key）          |
| session      | store 创建     | 关闭播放器/退出详情  | 最近观看写 series 层    |
| playback     | store 创建     | 切源、关闭播放器     | 当前集进度写 episode 层 |
| subtitles    | store 创建     | 关闭播放器清轨道列表 | 季级选中项写 season 层  |
| ui           | store 创建     | 关闭播放器收起控制器 | 否                      |
| playlist     | 详情页 provide | 详情页卸载           | 否                      |

## 数据流

1. 详情页组装 `PLAYER_PLAYLIST`（`createPlaylist()` 的扁平结果）并 provide。
2. 详情页点击某集 → `VideoBox.openAndPlay()` → `playerStore.setVideo()`。
3. `setVideo()` 写媒体身份 → 读取该季字幕轨道 → 标记最近观看 → 重置播放状态 → 恢复该集进度。
4. `VideoPlayer.vue` 监听 `videoPath` 切源，把媒体事件写回 `playback`；`VideoEpisodes.vue` 从 playlist 计算当前索引与前后集。
5. 播放结束由 `VideoPlayer` 发出 `autoNext`，控制器根据 `canPlayNextEpisode` 与自动连播偏好决定是否切下一集。

`setVideo()` 的异步进度恢复之后必须核对 `videoRequestVersion`，旧请求不能覆盖新切换结果；这个约束在拆分后仍然有效。

## 播放列表

`PlaylistEntry` 只含 `seriesId/seriesTitle/seasonId/seasonTitle/episodeId/episodeTitle/videoPath`，不依赖 `Series`、`Season`、`Episode` 实例。好处：

- 播放器不再 `inject(DETAIL_SERIES_DATA)`，详情页的数据层变化不会穿透到播放器；
- 合并系列的成员季在详情页拼接后再摊平，播放器不需要理解合并关系；
- 后续安卓/桌面壳可以直接构造同一结构，不需要复制领域模型。

`canPlayNextEpisode` 由 `watch(canNext)` 同步，禁止在 computed 求值期间写 store。

## 存储

所有本地数据经 `@/storage` 的 `StorageDatabase` 表接口落盘：默认 IndexedDB，失败回退 localStorage；settings / series_state / season_state / episode_state 四张表由同一份 schema 描述，并可由解析器生成 SQLite DDL。localStorage 不设置过期时间，按已存字符数做容量淘汰，settings 永不淘汰。旧版 `videoInfo` 等键在数据库首次创建时直接清除，不做迁移；主题首帧同步读取是唯一例外。完整规则见 [storage.md](storage.md)。

## 尚未抽象的部分

- `VideoPlayer.vue` 仍直接持有 `<video>` 与 `hls.js` 实例，`VideoCore.vue` 仍直接调用 Fullscreen API。下一阶段应抽 `MediaTransport`（load/play/pause/seek/字幕/截图）与 `PlatformAdapter`（全屏、剪贴板、后台暂停、返回键、wake lock），再让安卓 WebView 或原生播放器替换实现。
- 当前仍是单个全局 Pinia store；多播放实例不是目标，暂不引入 per-instance controller。若未来需要小窗/画中画，再按 `player/` 模块创建实例级 controller，Pinia 只保留偏好与最近观看。
- `canPlayNextEpisode` 仍存在 store 中，因为 `VideoPlayer` 在播放结束时需要读取；列表本身由 playlist 派生。

## 约束

- `stores/player.ts` 与 `player/preferences.ts` 会被应用入口引用，禁止直接或间接引入 `hls.js`；能力探测使用 `@/utils/hls-support`。
- 播放器组件不 import `Series`/`Season`/`Episode` 或详情页 API。
- 新增状态先按生命周期选模块，不要继续堆回门面文件；对外字段改名或删除必须同步检查 13 个调用点。
