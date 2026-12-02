# Host 校验：补上 DNS rebinding 这个缺口

## 问题

已有的三层防护全部建立在「源地址」和「请求来源」上：

| 层                  | 判断依据                            | 正常访问                    |
| ------------------- | ----------------------------------- | --------------------------- |
| `appToken()`        | `socket.remoteAddress` 是回环就免配 | 本机浏览器                  |
| `localOnly()`       | 源地址是回环或本机网卡 IP           | 只能在电脑上改 AI / Bangumi |
| `csrf()` / `cors()` | `origin.hostname === host.hostname` | 页面与 API 同主机           |

DNS rebinding 让这三条**同时成立**，而攻击者什么都没伪造：

1. 攻击者域名 `evil.com` 短 TTL（0 秒）解析到攻击者服务器，页面在 `http://evil.com:47824/` 加载；
2. 页面里的脚本循环 `fetch('http://evil.com:47824/...')`；
3. 攻击者把 A 记录改成 `127.0.0.1`，浏览器重新解析后请求打到本机 API；
4. 服务端看到：源地址 `127.0.0.1`（回环，前两层放行）、`Origin: http://evil.com:47824` 与 `Host: evil.com:47824`（相等，第三层放行）、端口 47824 在 `ALLOWED_PORTS` 里、CORS 回显该来源并允许凭证。

于是攻击者页面可以：读片库全部数据、`GET /data/settings`（密钥只回显尾四位，但 baseUrl / 模型 / 代理 / Bangumi 用户名都在）、`GET /pair/code` **拿到配对码**再用 `POST /pair` 换 token、`PUT /data/settings` 把 AI baseUrl 改成自己的服务器。

写请求需要 CSRF 令牌，但 rebinding 到 47823 就能读到 `index.html` 里的 `<meta name="csrf-token">`，所以写也挡不住。

这不是理论推演：`isAllowedSource()` 的实现只比较 hostname 相等（`src/security/csrf.ts:106`），`isLoopbackRequest()` 只看 `remoteAddress`（`middlewares/app-token.ts:23`），两条都没有任何「这个主机名属于本机吗」的判断。

## 修法

`Host` 头由浏览器按请求 URL 填写，脚本改不了——rebinding 时它必然是攻击者的域名。所以校验 `Host` 是唯一能识破 rebinding 的地方。

新增：

- `src/security/local-host.ts`：`localHostnames()` 生成白名单（`localhost`、`127.0.0.1`、`::1`、全部网卡地址、`os.hostname()`、模拟器别名 `10.0.2.2`），缓存 10 秒；`hostNameOf()` 处理 `host:port`、`[::1]:port`、裸 `::1` 与结尾的点；`isAllowedHost()` 判断。
- `middlewares/host-guard.ts`：不在白名单就 `403` + `text/plain`，并记一条 `security.host_rejected` 日志。

注册位置：

- `cli/server.ts`：`response()` 之后、`cors()` **之前**。必须早于 CORS，否则被拒的响应仍会带上 `Access-Control-Allow-Origin`，跨站页面就能读到「我被拒绝了」，也能借此探测。
- `cli/web.ts`：`downloadFiles()` 之前。静态端口本身没有数据接口，但 rebinding 能读到页面里的 CSRF 令牌，纵深上一起挡。

拒绝时直接写响应、不抛 `ApiError`：`cli/web.ts` 没有 `error()` 中间件（只有 `app.on('error')`），抛错会变成 500 且两边行为不一致。

放行 `10.0.2.2` 不削弱防护：它是 Android 模拟器对宿主回环的映射，而 rebinding 的 `Host` 永远是域名。

## 验证

单元测试 `test/server/host-guard.test.ts`（10 条）：解析各形态、白名单构成与缓存、中间件放行/拒绝/无 Host。

两个服务各起一次实测（`SERVER_PROTOCOL=http SERVER_PORT=3020 WEB_PROTOCOL=http WEB_PORT=3021`）：

| 请求                                                               | 结果                                           |
| ------------------------------------------------------------------ | ---------------------------------------------- |
| `curl http://127.0.0.1:3020/data/series`（Host 默认）              | `200`                                          |
| `curl -H "Host: evil.com:3020" .../data/series`                    | `403`「请通过 localhost 或本机 IP 访问本服务」 |
| `curl -H "Host: evil.com:3020" .../pair/code`                      | `403`（修复前这里会返回配对码）                |
| `curl -H "Host: 192.168.10.5:3020"`（本机网卡 IP）                 | `200`                                          |
| `curl -H "Host: 10.0.2.2:3020"`（模拟器）                          | `200`                                          |
| `curl -H "Host: evil.com:3020" -H "Origin: http://evil.com:3020"`  | `403`，响应头**无** `access-control-*`         |
| `curl -H "Host: evil.com:3021" http://127.0.0.1:3021/`（web 端口） | `403`                                          |

`tsc -p server/tsconfig.build.json` 通过；全量 `vitest` 80 文件 / 735 用例通过。

## 没改的部分

`PairingController` 的 `GET/POST /pair/code`、`POST /pair/reset` 仍只认回环（`isLoopbackRequest`），而 `localOnly()` 认「回环 + 本机网卡 IP」。两者不一致：用 `https://192.168.10.5:47823` 打开 PC 页面的用户能看到 AI / Bangumi 配置，却拿不到配对码（403）。

这不是安全问题（放宽到本机网卡 IP 是安全的，同网段设备无法伪造源地址完成 TCP 握手），属于可用性取舍，本次不动。要统一的话把 `PairingController` 里的 `isLoopbackRequest` 换成 `isLocalRequest` 即可。
