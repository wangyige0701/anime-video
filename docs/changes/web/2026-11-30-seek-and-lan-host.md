# seek 不改变播放状态，内网访问改按页面主机解析接口地址

- 日期：2026-11-30
- 模块：web
- 类型：修复
- 涉及模块：web / shared

## 背景

两处与「服务端在本机、客户端可能在内网其它设备」这一使用方式冲突的缺陷：

1. **快进会强制起播**。`commands.seekBy()` / `backToStart()` 在跳转后无条件调用 `store.play()`；`VideoTimeline` 的拖拽提交也是 `seek → nextTick → play()`。暂停状态下按方向键、按 `Home`、拖动进度条都会开始播放。分片是服务端按请求实时 remux 的，这段没人看的播放会持续拉流并触发无关的分片生成，属于纯粹的浪费。
2. **接口地址固定为配置里的 `localhost`**。`SERVER_URL` 用 `__APP_CONFIG__.server.host` 拼接，配置值是 `localhost`。桌面本体访问没问题，但手机通过 `192.168.x.x:3001` 打开页面后，接口与 m3u8 仍指向 `localhost:3000`，也就是手机自己，全部连不上。

## 目标与取舍

- 跳转只移动进度，**不改播放状态**：暂停仍是暂停，播放仍是播放。播放中本来就不需要 `play()`（`<video>` 会自己续播），所以直接去掉这次调用即可，不需要记录并恢复状态。
- 时间轴拖拽期间必须先 `pause()`，因此需要记录「本次拖拽开始前的播放意图」，提交时按该意图决定是否恢复；意图在 `startDragging` / `handleTrackClick` 时捕获，而不是在 `seek()` 里捕获（那时已经被自己暂停了）。
- `SERVER_URL` 只在**配置为回环地址**时改用页面 `location.hostname`，其余情况尊重配置。这样桌面本体（页面 hostname 也是 localhost）行为不变，内网设备自动指向同一台主机的局域网地址。
- 没有走「配置文件填局域网 IP」的方案：IP 会随 DHCP 变化，且同一份配置要同时服务本机与内网设备。

## 涉及文件

| 文件                                         | 改动                                                        |
| -------------------------------------------- | ----------------------------------------------------------- |
| `web/src/player/commands.ts`                 | `seekBy()` / `backToStart()` 去掉 `play()`，只做跳转        |
| `web/src/video/components/VideoTimeline.vue` | 拖拽/点击前记录播放意图，提交时按意图恢复                   |
| `shared/server-route-config.ts`              | 新增 `resolveServerHost()`，`SERVER_URL` 改为按页面主机构建 |
| `web/test/player/commands.test.ts`           | 用例改为断言「不改变播放状态」，补 `backToStart` 用例       |
| `test/web/server-host.test.ts`               | 新增 4 条，覆盖回环替换、显式主机、无 `location`            |
| `docs/modules/web/player-architecture.md`    | 命令表描述同步                                              |

## 行为变化与兼容性

- 暂停下：方向键快进/快退、`Home` 回开头、时间轴拖拽都只移动进度，不会起播。
- 播放中：三个入口行为与之前完全一致。
- 桌面本体访问：`SERVER_URL` 仍是 `http://localhost:3000`，无变化。
- 内网设备访问：接口、图片、m3u8 全部指向被访问主机的 3000 端口。CSRF 的来源校验本来就是「页面主机 == 请求 Host 主机」，主机名统一后写操作可以直接通过；CORS 由路由级 `@Cors()`（`*` + 回显请求头）覆盖，`x-csrf-token` 预检也没问题。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm --filter server exec tsc -p tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run`：65 个测试文件、612 条用例全部通过。
- `pnpm --filter web build` 通过。

## 关联文档

- `docs/modules/web/player-architecture.md`「命令层」
- `docs/android-shell-analysis.md`（内网直连的前提条件）
