# 请求策略复核与上游并发配置

## 背景

两件事一起做：

1. 复核前端接口层的 `single` 配置。`axios-useful` 的三种策略里，`PREV` 的语义是「同一路径已有请求未完成时，**新的直接拒绝**」，所以它只适合写操作——用于列表获取会让重复请求莫名失败。
2. Bangumi 与 AI 的上游请求原本完全串行：一个系列常映射到多季、每季再对应多个条目，总耗时是「条目数 × 单次请求延迟」。需要把并发做成可配置项，并允许在设置页调整。

## 请求策略

`web/src/api.ts` 的注释现在就是约定，改动集中在这几个文件：

| 策略                       | 范围                                           | 文件                                              |
| -------------------------- | ---------------------------------------------- | ------------------------------------------------- |
| `AxiosRequest.Single.PREV` | 所有写操作                                     | `api/{series,season,episode,bangumi,settings}.ts` |
| 不设置                     | 列表获取、详情读取、检索、预览、探测、系统订阅 | 同上                                              |

具体清单：

- **PREV**：`refreshSeries`、`refreshSeriesById`、`mergeSeries`、`detachSeries`、`updateMergedSeasonOrder`、`updateMergedImageOrder`、`updateSeries*`、`removeSeries{Date,Status}`、`updateSeason*`、`updateEpisode*`、`applyBangumi`、`saveSettings`。
- **不设置**：`getSeries`、`getSeriesDetail`、`getSeasons`、`getSeasonById`、`getEpisodes`、`getEpisodeById`、`getSettings`、`matchBangumi`、`previewBangumi`、`probeAiSettings`、`probeBangumiSettings`、`subscribeSystemInfo`。

两个此前漏掉的写操作（`updateMergedSeasonOrder` / `updateMergedImageOrder`）原来走默认 `QUEUE`，本次补上 `PREV`：连续拖拽时前一次没落盘就拒绝下一次，避免两批完整顺序互相覆盖。

`NEXT` 的适用场景是「每次都要展示最新数据」的查询（分页表格、切换筛选条件）：新请求到来时中断旧的，避免先发后到的旧响应覆盖新结果。本项目分页列表不存在同路径并发请求，目前没有使用点；显式 `QUEUE` 同理，没有批量请求时不需要设置。

## 上游并发

设置项新增两个字段，默认值与边界：

| 字段                  | 默认 | 范围 | 作用                         |
| --------------------- | ---- | ---- | ---------------------------- |
| `ai.concurrency`      | 2    | 1–16 | 逐季 AI 对齐的并行数         |
| `bangumi.concurrency` | 3    | 1–16 | 条目拉取与关键词搜索的并行数 |

边界只有一处实现：`server/src/settings/store.ts` 的 `normalizeConcurrency()`。`src/schema/settings.ts` 的 zod 校验与设置页的 `el-input-number` 都对齐它，手改 `settings.json` 写出 0、负数、小数时按同一规则夹取。

使用点全在 `server/src/integrations/bangumi/sync.ts`，都走已有的 `src/utils/concurrency.ts` 的 `mapWithConcurrency()`：

- `loadSubjects()`：条目之间并行。单个条目内部仍串行——详情 → 剧集，剧集分页依赖 offset，并行没有意义。
- `searchCandidates()`：关键词之间并行，结果仍按关键词顺序拼接，`normalizeCandidates()` 的「先搜到的排在前面」不变。
- `runPreview()` 的逐季对齐：季之间并行（这一步会调模型，是最耗时的环节）。告警先在各自任务内收集，再按季顺序并回 `warnings`，界面提示顺序与季列表一致。

## 复核修复

实现完成后又逐项过了一遍失败路径，修掉两处：

1. **并发失败后仍在消耗上游**：`mapWithConcurrency()` 原来在 `Promise.all` 首次 reject 后，其他协程仍会继续领取下标，把剩下的条目光拉完。现在加了失败标记，任一任务抛错后其余协程跑完当前任务即退出。对 `loadSubjects()` 直接有效——并发拉 3 个条目时其中一个 404，不会再白白请求后面所有条目。
2. **数字输入清空会提交非法值**：`el-input-number` 被清空时 `v-model` 可能是 `undefined` / `null`，直接进补丁会让服务端整单 400。现在 `buildAiPatch()` / `buildBangumiPatch()` 用 `Number.isFinite()` 过滤掉非数字，清空等于「不修改」。

## 三项收尾修复

复核后列出的三个已知问题一并处理：

1. **剧集分页多翻一倍**：`getSubjectEpisodes()` 原来传 `limit=200`，而 Bangumi v0 单页上限是 100——传 200 只会拿到 100，代码按实际返回条数累加 offset 虽然不会出错，但请求数比预期多。改为常量 `EPISODES_PAGE_SIZE = 100`，长番的请求数减半。
2. **每次请求都重建连接**：`http.ts` 原来固定 `agent: false`，串行请求也要重新 DNS + TCP + TLS 握手。改为模块级 keep-alive agent（`maxSockets: 16` 对齐并发上界）。有 CONNECT 隧道时仍强制 `agent: false`，否则 agent 会另建连接把隧道晾在一边。新增用例用本地服务数 TCP 连接数，连续三次请求只建立一条连接。
3. **边界值三处硬编码**：`1` / `16` 原来分别写在 `store.ts`、`schema/settings.ts` 和两个 Vue 卡片里，`1000` / `300000` 同样。新增 `shared/settings-limits.ts`，三端共用；默认值也一并收拢，`web/src/utils/settings.ts` 的回退值不再是裸数字。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：49 文件 / 520 例通过。
- 新增/更新用例：两个配置的并发夹取与默认值、设置补丁的并发字段、`settingsUpdateSchema` 的并发校验文案。
- 未做真实上游联调：并发上限是否触发 Bangumi 429 需要按实际网络环境观察，建议先从默认值 3 开始。

## 已知限制

- 并发是**服务端全局**的，按请求读取设置，不区分是哪个浏览器标签页发起的。
- 调高后没有内置退避以外的保护：Bangumi 返回 429 时仍走 `requestJsonWithRetry()` 的 0.8s / 1.6s / 2.4s 退避，只是把失败推迟，不会自动降低并发。
