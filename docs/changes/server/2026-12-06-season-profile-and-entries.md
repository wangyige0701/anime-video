# 季级元数据、条目归属与列表季摘要

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：server、web、shared

## 背景

`Season` 只有 `id / sort / path / title / episodes`，首页 `GET /data/series` 也只返回 `getValueOmitSeasons()`。要让「不同季分开、有各自上线时间、各自绑定 Bangumi 条目」成立，先得让数据层承载季资料并让列表拿到季摘要——否则前端只能再发一轮 `GET /seasons/:seriesId`，或凭空再建一套缓存。

本轮只做**数据与接口**：季字段、归一化、独立性判定、列表摘要与写入端点。首页按季展示、季详情页、图片图集在后续批次。

## 目标与取舍

- **平铺字段，不嵌套 `profile`**：`Entity.field()` 按配置字段名派生，平铺后每个字段都能复用现有 `write()` / `collect()`，旧配置零迁移。
- **`asEntry` 的缺省派生只在读取层一处**：前端与编排层只读该字段。绑定条目不会自动把季翻成独立（避免覆盖用户的显式选择）。
- **列表字段叫 `seasonEntries` 不叫 `seasons`**：详情 DTO 的 `seasons` 含 episodes，同名容易被拿去构造 `Season` 实例，造成「季已挂载」的静默 bug。
- **`seriesId` 是 DTO-only**：存储本来就嵌套在系列里，再存一遍只会多一个会失同步的字段；季详情页需要它做面包屑与 `markViewed`。
- **季资料一个端点覆盖多个字段**：同步确认页是一次原子提交，拆成多个请求会出现「写了一半」。系列已有字段仍保持「一个字段一个端点」。
- **`Episode.sourceId` 只做追溯**：换源去重与「这一集已经是该源」判断用它，播放、排序、同步都不依赖。

## 涉及文件

| 文件                                              | 改动                                                                                                     | 原因                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `types/videos.d.ts`                               | Season 新增 8 字段、`SeasonIndexItem`、`SeriesIndexItem`、Season/Episode 存储类型；Episode 加 `sourceId` | 数据契约                        |
| `shared/season-entry.ts`                          | 新增 `isSeasonEntry` / `normalizeHostSeasonId` / `normalizeSubjectIds`                                   | 前后端共用纯函数                |
| `server/data/season.ts`                           | 新字段 getter、`getValueForIndex`、`updateProfile` / `updateEntry`、读取层默认值与归一化                 | 数据层                          |
| `server/data/series.ts`                           | `getValueForIndex`、`getSeriesId()`                                                                      | 列表 DTO 与季的 `seriesId`      |
| `server/data/episode.ts`                          | `sourceId` 缺省与写入                                                                                    | 片源追溯                        |
| `server/data/entity.ts`                           | `field()` 允许 DTO-only 字段                                                                             | `path` / `seriesId` 只有 reader |
| `server/src/schema/season-profile.ts`             | 新增                                                                                                     | 参数校验                        |
| `server/controller/SeasonController.ts`           | `profile` / `entry` 端点 + `commitSeason()`                                                              | 写入边界                        |
| `server/controller/SeriesController.ts`           | 列表切到 `getValueForIndex()`                                                                            | 季摘要                          |
| `web/src/{api,data}/season.ts`                    | 新字段、`updateProfile` / `updateEntry`                                                                  | 前端数据层                      |
| `web/src/data/series.ts`、`web/src/api/series.ts` | `seasonEntries` + `syncSeasonEntries`                                                                    | 列表态摘要                      |

## 实现要点

- `resolveSeasonConfig()` 每次解析都补默认值并归一化 `subjectIds` / `images` / `hostSeasonId`，但**不安排写盘**；扫描不会因为补默认值产生磁盘写入。
- `updateEntry()` 取同系列其它季的 `asEntry` 组成独立集合；`asEntry=true` 直接清空挂靠，`asEntry=false` 时目标不在集合内就抛 400，不落半截数据。
- `Season.getValueForIndex()` 的 `cover` / `imageCount` 来自 `readers.images`（排好序的绝对路径），不额外存字段；`seriesTitle` 让成员系列的季也能标出所属系列。
- 前端 `Series` 构造时同时接收 `ISeries`（详情）与 `SeriesIndexItem`（列表），只把 `seasonEntries` 存进独立 ref，**不构造 Season**。

## 行为变化与兼容性

- `GET /data/series` 返回值多了 `seasonEntries`；字段形状与现有 `Series` 兼容（`SeriesIndexItem extends SeriesSummary`）。
- 季 DTO 多了 9 个字段（含 `seriesId`），旧前端忽略即可；`Season` 类型新增必填字段，前端数据层已同步，其它构造点若出现编译错误以服务端 DTO 为准补齐。
- 旧库文件的季没有这些字段：读取时补默认值，不写盘；`images` 的历史单图字符串会转成一条记录，图片文件搬进 `.img` 仍由后续迁移批次完成。
- `Episode.sourceId` 旧数据读到空串，不需要迁移。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run test/shared/season-entry.test.ts server/test/video.test.ts`：15 例通过（资料覆盖、日期清除、绑定归一化、独立/并入校验、列表摘要字段集合）。
- `pnpm exec vitest run`：899 例通过。
- 未验证：真实 HTTP 请求（端点参数模式已由类型与 zod 覆盖，尚无界面调用）。

## 关联文档

- `server/AGENTS.md`「Season 与 Episode 扫描」「数据接口边界」
- `docs/modules/server/season-profile.md`
