# 系统信息采样与广播

`server/src/system/broadcast.ts`。负责采集本机 CPU / 内存占用，并通过统一事件连接（见 [event-stream](event-stream.md)）推给前端状态栏。**控制器不参与**：`controller/` 只放路由，采集循环放这里。

## 为什么单独成模块

- 采集是**进程级长驻行为**，与任何一次请求无关；放在控制器里会让「模块被 import」变成「服务已启动」的隐式前提，也让路由文件同时承担生产者职责。
- 它有自己的生命周期（定时器、订阅数、并发保护），和 `controller/` 那种一个方法一件事的形状不同。
- 单测可以直接构造 `SystemInfoBroadcaster`、注入假采集函数，不必起 HTTP 服务。

## 组成

| 成员                                    | 作用                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `collectSystemInfo()`                   | 采一次 CPU / 内存，返回字节单位的 `SystemInfo`；失败抛错               |
| `SystemInfoBroadcaster`                 | 采集循环：`start()` 立即采一次后每 `SYSTEM_INFO_INTERVAL_MS`（2s）一轮 |
| `bindSystemInfoBroadcast(broadcaster?)` | 用 `eventBus.onCount()` 把循环接到订阅数上，返回取消绑定函数           |

## 规则

- **有人看才采集**：`bindSystemInfoBroadcast()` 在 `server/cli/server.ts` 组装进程时调用一次；订阅数 > 0 启动，归零即 `stop()`。没有前端在听就彻底停下，不在后台空转。
- **不并发采集**：`collecting` 挡住重入；`start()` 重复调用也只维持一条循环（多个订阅者陆续进来是常态）。
- **失败不断流**：采集异常广播 `{ type: 'error', data: { message } }`，下一轮照常排；状态栏显示上一轮数据比清空更好。
- **载荷套统一外壳**：推送 `Response<SystemInfo>` 的 body（`{ code, data, success, message, timestamp }`），前端按 `event.data.success` / `event.data.data` 解析，不需要兼容分支。
- **指标缓存与广播解耦**：CPU 走 2s 缓存，内存 5s（变化慢），但广播节奏固定 2s，前端看到的是稳定帧率。

## 启动接线

```ts
// server/cli/server.ts 的 getInstance()
bindSystemInfoBroadcast();
```

不要放进 `EventsController` 或任何控制器模块的顶层：那等于把「被扫描到」当成「服务已启动」。`GET /data/system` 已随本次整理删除——前端只走 SSE，没有消费方。
