# 系统信息采集从控制器拆成独立模块

- 日期：2026-12-06
- 模块：server
- 类型：重构

## 背景

系统信息的采样循环、定时器和事件广播此前都写在 `server/controller/SystemController.ts` 里，靠「文件被控制器扫描到」这个副作用启动。这带来三个问题：

1. **控制器职责被撑破**：`controller/` 里都是「一个方法一个路由」，这里却挂着模块级定时器、`onCount` 绑定和采集状态机；
2. **启动时机隐式**：采集器能跑起来的前提是控制器目录被扫描，换加载方式或做局部测试时会莫名其妙不工作；
3. **没法单独测**：验证采集节奏只能起 HTTP 服务。

顺带发现 `GET /data/system`（控制器里唯一的路由）**已无消费方**——前端状态栏在统一事件连接改成 SSE 后只订阅 `system` 事件，桌面端与安卓壳都不调这个接口。

## 改动

- 新增 `server/src/system/broadcast.ts`：`SystemInfo` / `SystemInfoEvent` 类型、`collectSystemInfo()`、`SystemInfoBroadcaster`（可注入采集函数）、`bindSystemInfoBroadcast()`。原有行为逐条保留：2s 一轮、CPU 缓存 2s / 内存 5s、不并发采集、失败推 `error` 事件后继续、载荷仍是 `Response<SystemInfo>` 的 body。
- `server/cli/server.ts` 在 `getInstance()` 里调用 `bindSystemInfoBroadcast()`：进程组装处接线，不再依赖控制器被 import。
- 删除 `server/controller/SystemController.ts`，`GET /data/system` 下线（无消费方；前端只走 `system` 事件）。
- 新增 `test/server/system-broadcast.test.ts`（7 例）：立即采样、重复 `start()` 只维持一条循环、上一轮未结束不并发、失败推 `error` 后继续、`stop()` 后停、订阅数启停、多订阅者只一条循环。
- 文档：新增 `docs/modules/server/system-info.md`；`event-stream.md` 的组成表与事件表改指向新模块；`server/AGENTS.md` 增加「采集循环不进控制器」。

## 验证

- `pnpm exec vitest run test/server/system-broadcast.test.ts test/server/event-bus.test.ts`：12 例通过；
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`：通过；
- 起开发服务实测：`curl -N /data/events` 每 2s 收到 `event: system`（CPU 在变、内存因 5s 缓存保持不变），`/data/system` 返回 404。

## 备注

`server/dist.bak/` 是 12-04 手工备份的旧 `server/dist` 编译产物（`config.yaml` + 编译后的 JS，101 个文件、675K），只在 `.git/info/exclude` 里被忽略，无任何脚本引用，内容可从对应历史提交重建；当前 `server/dist` 与根 `dist/` 都已是更新的产物。
