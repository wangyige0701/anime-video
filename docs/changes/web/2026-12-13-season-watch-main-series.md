# 季详情页的观看记录改用主系列键，与系列详情页对齐

## 背景

用户反馈：同一季的同一集，在系列详情页与季详情页的「历史浏览记录」互相对不上。

## 事实核对

播放记录、历史条目与播放进度都按 `VideoPlayData.seriesId` 落库：

| 数据 | 键来源 |
| ---- | ------ |
| `series_state`（上次看到哪季/哪集） | `VideoInfoStorage.create(seriesId, …)`，`seriesId` 来自 `session.applyPlayData()` |
| `episode_state`（每集进度） | `playback.seek()` 用 `getScope()`，同一份 `session` 身份 |
| `history_state`（历史列表） | `VideoBox.setVideo()` 里的 `markViewed(data.seriesId)` |

两页传入的 `seriesId` 不一样：

- 系列详情页：`play($event, season, series.value)` → 主系列。合并成员的季也用主系列；
- 季详情页：`seriesId = season.value.seriesId` → **季归属的系列**。合并组里这是成员系列。

同一个季、同一集因此在两套键下各存一份：系列页读主系列、季页读成员系列，进度、最近观看、
历史条目全部对不上；首页/历史页还会把成员系列当成独立作品列出来。

## 改动

`views/season/[seasonId]/[name].vue` 拆开两个 id，按用途对号入座：

| 用途 | 用哪个 | 理由 |
| ---- | ------ | ---- |
| 播放记录、历史、`PLAYER_PLAYLIST`、播放器标题、返回链接 | `mainSeriesId` | 合并组对用户是一个入口，记录必须与系列详情页同一个键 |
| 取季资料回落、头图回落、`refreshSeries`、图片上传、季级 Bangumi 同步 | `ownerSeriesId` | 季与集在归属系列下面，图片也必须落在它的 `.img` |

- 主系列由 `utils/seriesMain.ts` 的 `mainSeriesIdOf()` 反查，**与首页 `buildEntries()` 共用**
  （`entries.ts` 里原来的私有实现移到这里，避免两份口径）。不是成员时原样返回。
- 季页补「上次看到」的恢复：`storedLastEpisodeId = getLastEpisodeId()`，`lastEpisodeId` 先取实时记录、
  再回落它——此前季页只读 `playerStore.lastEpisodeId`，进入页面时已被 `reset()` 清空，标注永远不显示。
  换源后同样重读一次（id 映射刚落库）。
- 顺带修正：合并成员的季，「返回主系列」与窄屏 `host-link` 原来指向成员系列（列表里没有入口），
  现在指向主系列并显示主系列标题；播放器标题也从成员名改为主系列名。

## 旧数据

按用户明确要求**不做迁移**：只保证之后的写入键一致。修复前写在成员系列键下的
`series_state` / `episode_state` / `season_state` 不再被读取（等于不显示），
旧的 `history_state` 成员条目仍可能出现在历史页。这些数据都只在本机、可重新产生。

## 验证

- `test/web/series-main.test.ts` 5 例：成员映射、主系列/独立系列原样、自引用忽略、悬空 id 回退。
- `entries.test.ts` 16 例（改为共用 `buildMemberToMain` 后行为不变）、`video-play` 2 例、
  `last-watched` 4 例通过；`vue-tsc`、`build-only`、`check-undefined`（590 文件）、
  `check-vue-tags`、`git diff --check` 通过。
- 运行时（Edge headless，临时 profile，不碰用户数据；成员季「乡下大叔成为剑圣 第二季」）：
    1. 成员键造旧记录 → 刷新：主系列键仍为空（不迁移），`.last-episode` 标注 0（旧数据不显示）；
    2. 主系列键造记录 → 刷新：`.last-episode` 标注 1（季页恢复并标注）；
    3. 清空两表后在季页点第一集：`series_state` 写入主系列键（`lastEpisodeId` 为该集）、成员键为空，
       `history_state` 同样只写主系列键；0 个 page error。
- 桌面 `.back` 与窄屏 `host-link` 的 href 均为 `/9bb0636…/乡下大叔成为剑圣`（主系列），
  窄屏文案「主系列 / 乡下大叔成为剑圣」。
- **未验证**：`episode_state` 进度行（headless 无解码，`seek()` 不触发）；它用同一份
  `session` 身份写键，与已验证的 `series_state` 同源。真实播放的换源/续播仍建议你在界面上点一次。

## 边界

`Series.getAllSeries()` 首次会触发一次全量请求（首页通常已初始化）；失败时反查退回归属系列，
记录键回到修复前行为（页面本身也会缺主系列数据），不会报错。
