# 局域网发现与设备配对

## 背景

手机端要能自己找到 PC、并且在没有桌面 UI 的前提下完成一次身份确认。分两件事：发现（怎么找到）与配对（凭什么允许访问）。

## 发现：API 进程内的一个 UDP socket

- `server/src/discovery/protocol.ts`：探测包是固定字符串 `ANIME_VIDEO_DISCOVER/1`，应答是一行 JSON。壳端不必引 JSON 解析器发探测包，服务端也不必反序列化任何输入。
- `identity.ts`：应答含服务名、版本、两个端口、是否 HTTPS、服务器证书 SHA-256 指纹、是否需要配对。**不含地址字段**——客户端用 UDP 包的来源地址，多网卡时那才是唯一可靠的答案。
- `service.ts`：`start()` 在 HTTP 监听成功之后 bind，`stop()` 关闭。端口被占用时抛出带出路的错误，并让整个启动失败：半启动状态下客户端会一直发现不到服务，比直接报错更难排查。

两条硬性约束：

1. **只应答来源地址**，绝不广播应答；
2. **同一来源 1 秒内只应答一次**——UDP 无握手，能被任意触发又放大流量的服务就是现成的反射器。

发现挂在 API 进程里而不是独立进程：API 停了就该发现不到，而不是让客户端连一个已经关掉的服务。这也省掉一个常驻 Node 进程（30–50MB）。

## 配对：一次性码换长期 token

`server/src/pairing/store.ts` 把状态写在数据目录的 `pairing.json`：

- 配对码 6 位、默认 5 分钟有效、**用一次即失效**；
- token 是 32 字节随机值，磁盘上**只存 SHA-256**，校验用 `timingSafeEqual`；
- 所有写操作串行化，避免配对与校验并发时互相覆盖；
- `attempts.ts` 按来源地址限流：10 分钟内失败 10 次即拒绝，成功后清零。

`server/middlewares/app-token.ts` 注册在 CSRF 之前：回环地址、`OPTIONS`、`/pair` 开头的路径放行，其余局域网请求必须带有效 token。**PC 浏览器走回环，不需要配对**——配对要防的是「同网段陌生设备随手打开网页」，不是使用者自己。

## token 的两种承载

| 场景                              | 承载                                    | 原因                                             |
| --------------------------------- | --------------------------------------- | ------------------------------------------------ |
| 浏览器（含手机 WebView 里的页面） | 同站 `HttpOnly; SameSite=Strict` cookie | 跨端口同主机共享，页面脚本读不到，跨站请求带不上 |
| 原生客户端                        | `x-app-token` 请求头                    | 没有 cookie 容器                                 |

cookie 方案要求跨源请求处于 credentials 模式，所以三处配套改动：前端 axios `withCredentials: true`、hls.js `xhrSetup` 打开 `xhr.withCredentials`、CORS 回 `Access-Control-Allow-Credentials: true`（回显来源时 `*` 本来就不生效）。漏掉任何一处，局域网设备都会表现为「一直未配对」。

`/pair` 路径同时豁免 CSRF：客户端这时还没有页面，拿不到页面令牌；安全性由配对码与限流保证，来源校验仍然生效。

## CLI

```text
pair code [--json]     # 显示/生成配对码
pair status [--json]   # 配对开关、发现端口、已配对设备数、配对码剩余时间
pair reset [--json]    # 清除全部配对
```

直接读写数据目录，不经过 manager，服务没启动时也能用——面板与排障都需要这一点。

## 验证

- 单测 23 条：配对码生命周期（固定位数、有效期内复用、过期换新、一次性）、token（可校验/伪造拒绝/磁盘无明文/清除即失效/多设备独立）、限流（阈值、清零、来源隔离）、发现（探测包匹配、应答字段、错误内容沉默、限流）、token 中间件（回环、伪造、头、cookie、预检与配对路径、关闭开关）。
- 端到端（临时端口 3120，跑完即停）：`POST /pair` 200 + `Set-Cookie` + token；同一码再用 401；错码 401；格式非法 400；`GET /pair/code` 200；`/pair/status` paired=true；`POST /pair/reset` 清除 1 台。
- `server build` 通过（确认 `~server/package.json` 这类 JSON 导入在打包产物里能解析）。
