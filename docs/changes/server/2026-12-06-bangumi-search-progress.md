# 匹配检索进度：轮询端点 + 前端进度行

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：server、web、test

## 背景

`match` 是同步请求：搜索与模型挑选都在同一个响应里返回。页数调大后每个关键词要串行翻 2–5 次，上游单次实测 2–11s，期间前端只有一整块 loading —— 用户不知道是在查第几页，也不知道卡住了没有。

顺带补掉一处测试缺口：`runMatch → searchCandidates → collectSubjectPages` 的页数传递此前没有直接用例（`searchCandidates` 没有注入点），搜索链路的「页数真的传下去了吗」只能靠肉眼。

## 实现要点

**服务端进度表**（`server/src/integrations/bangumi/progress.ts`）：

- 进程内 `Map<seriesId, 快照>`，快照包含 `pages`、每个关键词的 `donePages / rows / done`、累计 `rows`、阶段 `search | model`；
- 编排层发事件（`begin` / `page` / `model`），控制器用 `recordSearchProgress()` 写表 —— 编排层不认识 `seriesId`，也不认识存储；
- `readSearchProgress()` 返回**副本**，轮询方改不到服务端状态；
- `match` 结束（成功或失败）在 `finally` 里 `clearSearchProgress()`，避免下一次打开对话框先看到上一轮的页数。

**端点**：`GET /data/series/:seriesId/bangumi/match/progress`，返回快照或 `null`；纯读、无副作用、不打日志（前端 700ms 轮一次，记日志会把日志刷满）。

**不放 SSE**：仓库没有流式通道，axios 封装是「请求 → 响应」，为一个 20 秒的进度另起长连接与心跳不值得。轮询请求很小，代价可接受。

**前端**：

- `useBangumiSync` 在 `loadMatch()` 开始时启动 700ms 轮询，`status.matching` 变假即停；接口失败跳过该轮，不影响匹配；
- 文案由纯函数 `describeSearchProgress()` 生成（可单测），`MatchStep` 只负责渲染一行 `.progress`：
  - 单关键词：「正在查询「X」第 2/3 页 · 已取回 12 条」；
  - 多关键词并行：「正在查询 3 个关键词（1/3 完成）· 已取回 24 条」；
  - 搜索结束：「正在让模型挑选条目…（已取回 N 条）」；
- `rows` 是去重前的原始条数，文案用「已取回」而非「候选」。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/bangumi/progress.ts` | 新增进度状态表与事件分发 | 中间状态需要一个可轮询的落点 |
| `server/src/integrations/bangumi/sync.ts` | `collectSubjectPages` 加 `onPage`、`searchCandidates` 加注入点与 `onPage`、`runMatch` 发 `begin`/`model` | 进度事件从取数层往上冒，顺带补测试注入点 |
| `server/controller/BangumiController.ts` | 新增进度端点；`match` 用 `runWithProgress()` 包裹 | 写表与清理都在控制器，编排层保持纯逻辑 |
| `web/src/@types/bangumi-sync.d.ts` | 新增进度类型 | 与 `progress.ts` 一一对应 |
| `web/src/api/bangumi.ts` | `getMatchProgress()` | 轮询入口 |
| `web/src/utils/bangumiSync.ts` | 新增 `describeSearchProgress()` | 文案拼装是纯逻辑，单独可测 |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts` | 轮询、`progressText` | 请求期轮询、结束时清理 |
| `web/src/components/detail/bangumi-sync/{MatchStep,SyncDialog}.vue` | 渲染进度行并透传文案 | 只做展示 |
| `test/server/bangumi-progress.test.ts` | 新增 8 例 | 状态表：覆盖、副本、清除、阶段切换 |
| `test/server/bangumi-search-pages.test.ts` | 新增 5 例 | 进度回调时机 + `searchCandidates` 页数传递与去重 |
| `test/web/bangumi-sync.test.ts` | 新增 5 例 | 进度文案四种状态 |

## 行为变化与兼容性

- 新增一个只读 GET 端点，`match` 的请求/响应结构不变。
- 前端在匹配期间多一条 12px 文案；轮询间隔 700ms，单次请求体极小。
- 进度表是进程内状态，重启即失效，不落盘、不进日志；同一系列的并发 match 真发生时 `begin` 覆盖旧状态。

## 验证

- `pnpm exec vitest run`：全量通过（新增 18 例，见上表）。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs` 通过。
- 未验证：浏览器里真实看到进度数字滚动——本机未起服务，进度链路靠单测（事件 → 快照 → 文案）覆盖，端到端需在真实库上跑一次 3 页匹配。

## 关联文档

- `server/AGENTS.md`「Bangumi 同步」章节；
- `web/AGENTS.md`「Bangumi 同步」章节；
- `docs/modules/server/bangumi-sync.md`「检索进度（轮询）」；
- `docs/modules/web/bangumi-sync.md`「检索进度」。

## 后续修正

2026-12-06：本条的轮询方案（`GET .../bangumi/match/progress`，前端 700ms 轮询）已被统一事件连接取代。进度改为 `bangumi.match.progress` 事件推送，一条 `/data/events` 承载它和系统信息；轮询端点已删除。详见 [2026-12-06-event-stream](2026-12-06-event-stream.md)。
