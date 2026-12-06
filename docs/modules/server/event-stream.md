# 统一事件连接（SSE）

一条 `GET /data/events` 承载当前所有的服务端单向通知。新增需要「服务端主动告诉前端」的功能时，往这个通道上加事件，**不要另开 SSE**。

## 组成

| 层           | 文件                                    | 职责                                                                 |
| ------------ | --------------------------------------- | -------------------------------------------------------------------- |
| 事件名       | `shared/events.ts`                      | `EVENT_NAMES` 与 `EVENT_TYPES` 白名单，前后端共用                    |
| 服务端总线   | `server/src/event/bus.ts`               | 按类型分发、记住每类最近一次、暴露订阅数变化                         |
| 服务端连接   | `server/controller/EventsController.ts` | 把总线内容写成 SSE 帧，带心跳与断连清理                              |
| 浏览器总线   | `web/src/event/bus.ts`                  | 单例 `EventSource`，按类型分发给订阅者，空闲即关闭                   |
| 系统信息生产 | `server/src/system/broadcast.ts`        | 采样循环，按 `system` 订阅数启停（见 [system-info](system-info.md)） |

## 协议

```
event: bangumi.match.progress
data: {"seriesId":"...","progress":{...}}

```

- 帧格式就是标准 SSE：`event: <name>` + `data: <json>` + 空行；
- 心跳是注释帧 `: ping`（25s），用于保活与让对端发现死连接；
- 连接建立后，服务端会把每种类型**最近一次**的数据先补发一遍（`eventBus.latestOf()`），新订阅者不必等下一轮采样；
- 没有重放历史、没有消息 id：这是状态广播，不是消息流，丢一帧下一次覆盖即可。

## 订阅模型

- 服务端按 `EVENT_TYPES` 逐类型订阅总线，所以新增事件必须同时加进那张表，否则不会出现在连接上；
- 总线提供 `onCount(type, handler)`：生产者可以「有人订阅才开始、没人就停」。系统信息采样就靠它启停（`bindSystemInfoBroadcast()` 在 `server/cli/server.ts` 里接线），避免后台空转；
- 浏览器侧 `subscribe(type, handler)` 返回退订函数；最后一个订阅者离开会关闭连接，下次订阅再重开（`EventSource` 自己负责断线重连，不自造重连逻辑）。

## 现有事件

| 事件                     | 载荷                                                        | 生产者                                                                    |
| ------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| `system`                 | `{ type: 'system' \| 'error', data: Response<SystemInfo> }` | `system/broadcast.ts` 的 `SystemInfoBroadcaster`（2s 一轮，按订阅数启停） |
| `bangumi.match.progress` | `{ seriesId, progress: Snapshot \| null }`                  | `bangumi/progress.ts`（`match` 期间）                                     |

## 约束

- **载荷必须可序列化**：总线不做类型检查，SSE 直接 `JSON.stringify`；
- **单个订阅者抛错不外溢**：总线捕获后继续广播，坏连接不能拖垮整条通道；
- **事件名一律进 `shared/events.ts`**：字符串各写一份迟早会打错；
- **不要在事件里放凭据或用户填写的正文**（例如匹配的补充说明）。
