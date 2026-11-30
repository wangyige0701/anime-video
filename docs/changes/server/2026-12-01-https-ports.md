# 发布端口改为 47823/47824 并接入 HTTPS

## 背景

移动端直连内网，页面与接口必须是同一个协议：页面 https、分片 http 会被浏览器按混合内容拦掉。因此两个服务都要能走 TLS，并且端口不能落在常见开发端口上。

## 端口

| 端口        | 用途         | 说明                                                 |
| ----------- | ------------ | ---------------------------------------------------- |
| `47823/tcp` | Web（HTTPS） | 未用 443/8443/3443（要么要管理员，要么常被工具占用） |
| `47824/tcp` | API（HTTPS） | 未用 3000/8080（撞车率高）                           |
| `47825/udp` | 发现广播     | 预留，与上面连号，下一阶段实现                       |

**端口被占用时启动直接失败，不自动换端口。** 换端口会让已经记住地址的客户端连到别的服务上，现象比启动失败更像「证书坏了」。`server/cli/listen.ts` 把 `EADDRINUSE` 转成带端口号与两条出路的结论（先 `cli stop`，或改配置），其它监听错误原样抛出。

## 开发态隔离

`config.yaml` 是发布态默认值（`https` + 47823/47824）。开发要同时避开正式端口和证书准备，所以 `front.cmd` / `back.cmd` 注入四个变量（外部已设置时保留）：

`SERVER_PROTOCOL=http`、`SERVER_PORT=3020`、`WEB_PROTOCOL=http`、`WEB_PORT=3021`。

必须成对注入协议：只改端口不改协议，前端仍会按 `https` 拼接口地址。直接 `pnpm --filter ... dev` 不经过这两个脚本，需要自行设置。

## 监听

`createAppServer(app, protocol)` 取代 `app.listen()`：`http` 直接建，`https` 先读证书再建，读不到就抛出带操作指引的 `CertificateError`（`cert create` 或把协议改成 http）。证书文件被改坏时在启动阶段就报错，不必等第一次握手失败。

`https.Server` 与 `http.Server` 都实现了 `closeIdleConnections()` / `closeAllConnections()`，因此 `shutdown.ts` 收敛成结构类型 `ShutdownServer`，关闭逻辑不必区分协议。

## 顺带修掉的测试硬编码

`test/server/csrf.test.ts`、`test/server/cors.test.ts` 里的端口全部改成从 `config.yaml` 读取，改端口不再连带改用例；`test/config-parser.test.ts` 的默认值断言同步更新。
