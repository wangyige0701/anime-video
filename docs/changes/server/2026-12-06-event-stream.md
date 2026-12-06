# 统一事件连接 `/data/events`：系统信息与匹配进度合并到一条 SSE

- 日期：2026-12-06
- 模块：server
- 类型：重构
- 涉及模块：server、shared、web

## 背景

上一版匹配进度用 700ms 轮询一个专用的 GET 接口。用户提出两点：进度应该走 SSE；并且应该有一个统一的广播模块，**一条连接承载多种单向通知**。仓库原本已经有一条专用 SSE（`/data/system/stream` 推系统信息），如果进度再开一条，前端就要维护两条长连接，以后每加一个通知类型还要再加一条——正是要避免的结构。

## 实现要点

**共享的事件名**（`shared/events.ts`）：`EVENT_NAMES` 定义 `system` 与 `bangumi.match.progress`，`EVENT_TYPES` 是「连接上会推送的全部类型」白名单。新增事件必须同时进白名单，否则订阅端收不到。放 shared 是因为前后端各写一份字符串迟早会打错。

**服务端总线**（`server/src/event/bus.ts`）：按类型分发、记住每类最近一次（`latestOf()`，供新连接补发）、`onCount()` 暴露订阅数变化（让生产者「有人订阅才启动」）。单订阅者抛错被吞掉，坏连接不能拖垮广播。

**统一连接**（`server/controller/EventsController.ts`）：`GET /data/events`，按 `EVENT_TYPES` 逐类型订阅总线并写成 SSE 帧；25s 一次 `: ping` 保活；客户端断开时退订并结束请求。

**系统信息迁移**：采集器改成 `start()/stop()` + `eventBus.emit('system', ...)`，启停挂在 `eventBus.onCount(EVENT_NAMES.systemInfo, ...)` 上；删除 `/data/system/stream` 端点。

**进度迁移**：`recordSearchProgress()` 写状态表后广播**完整快照**（前端不必自己拼关键词列表），`clearSearchProgress()` 推 `progress: null`；删除轮询用的 GET 端点。载荷带 `seriesId`，多个对话框同时匹配也不会串。

**浏览器侧**（`web/src/event/bus.ts`）：单例 `EventSource`，`subscribe(type, handler)` 返回退订函数；最后一个订阅者离开即关闭连接，`EventSource` 自己的重连策略不做改写。`subscribeSystemInfo()` 与 `useBangumiSync` 都改成订阅，不再各自持有连接。

## 涉及文件

| 文件                                                         | 改动                                        | 原因                                 |
| ------------------------------------------------------------ | ------------------------------------------- | ------------------------------------ |
| `shared/events.ts`                                           | 新增：事件名与白名单                        | 前后端共用一套名字                   |
| `server/src/event/bus.ts`                                    | 新增：分发、最近值、订阅数回调              | 统一广播的核心                       |
| `server/controller/EventsController.ts`                      | 新增：`GET /data/events` SSE                | 一条连接承载全部事件                 |
| `server/controller/SystemController.ts`                      | 采集器改为总线生产者，删除 `/system/stream` | 并入统一连接                         |
| `server/src/integrations/bangumi/progress.ts`                | 快照广播 + 结束推 null                      | 进度改推送                           |
| `server/controller/BangumiController.ts`                     | 删除进度轮询端点                            | 不再需要第二个接口                   |
| `web/src/event/bus.ts`                                       | 新增：单例 EventSource 与按类型分发         | 前端侧统一入口                       |
| `web/src/api/system.ts`                                      | 改为订阅 `system` 事件                      | 不再开 `/system/stream`              |
| `web/src/@types/bangumi-sync.d.ts`、`web/src/api/bangumi.ts` | 进度事件载荷类型；删除 `getMatchProgress()` | 接口随端点下线                       |
| `web/src/components/detail/bangumi-sync/useBangumiSync.ts`   | 轮询改为请求期间订阅                        | 进度实时到达、结束退订               |
| `test/server/event-bus.test.ts`                              | 新增 5 例                                   | 分发、退订、最近值、订阅数、错误隔离 |
| `test/server/bangumi-progress.test.ts`                       | 新增 2 例                                   | 快照广播与结束后推 null              |

## 行为变化与兼容性

- `/data/events` 是新增端点；`/data/system/stream` 与 `/data/series/:id/bangumi/match/progress` 已删除，返回 404。前端是本仓库自带的，同步更新，没有外部调用方。
- 前端长连接从「系统一条 + 进度一条」降为一条；没有订阅者时连接关闭，不常驻。
- 系统信息载荷保持原样（`{ type, data: Response<SystemInfo> }`），监控面板的消费逻辑不变。
- 匹配进度延迟从「最多 700ms」降到推送即时（同机通常 <50ms）。

## 验证

- `pnpm exec vitest run test/server/event-bus.test.ts test/server/bangumi-progress.test.ts`：15 例通过。
- 真实服务（`pnpm server dev`，3020）：
    - `curl -N /data/events` 连续收到 `event: system` 帧，约 2s 一条，载荷为完整的 `Response<SystemInfo>`；
    - `curl /data/system/stream` 与 `curl /data/series/1/bangumi/match/progress` 均返回 404。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs` 通过。
- 未验证：浏览器里同时打开监控面板与同步对话框时两条订阅共用一条连接的实际表现（需页面环境）；匹配进度的实时数字滚动同样未在页面上看过。

## 关联文档

- `docs/modules/server/event-stream.md`（新增，连接、协议、订阅模型与约束）；
- `docs/modules/server/bangumi-sync.md`「检索进度（事件推送）」；
- `docs/modules/web/bangumi-sync.md`「检索进度」；
- `server/AGENTS.md`、`web/AGENTS.md` 的相关条目。

## 后续修正

2026-12-06：本条的采集器还留在 `controller/SystemController.ts`，且保留了 `GET /data/system` 快照接口。同日已把采集循环拆到 `server/src/system/broadcast.ts`、在 `server/cli/server.ts` 接线，并删除无人调用的 `/data/system`。详见 [2026-12-06-system-info-module](2026-12-06-system-info-module.md)。
