# 反向代理（NAS + nginx）部署语义

- 状态：实现已就位，默认关闭。启用只需改 `config.yaml`，不改代码。
- 代码入口：`server/src/security/local-host.ts`（`isTrustProxyEnabled` / `allowedHostnames` / `isLocalRequest`）、`server/middlewares/{local-only,host-guard}.ts`。
- 相关：`docs/configuration.md`、`server/AGENTS.md`「访问控制」。

## 为什么现在就要定语义

`localOnly` 用**源地址**判断「是不是本机」。NAS 常见部署是：

```text
手机/另一台 PC → nginx（NAS 上，443）→ 127.0.0.1:47824
```

此时所有请求的源地址都是回环，`localOnly` 全部放行，只读 token 也能调 `/data/**` 写接口；同时 `hostGuard` 会因 `Host` 是代理域名而 403。两个后果都不对：要么打不开，要么开了等于没有写保护。

## 配置

```yaml
server:
    trustProxy:
        value: false
    allowedProxyHosts:
        value: []
```

- `trustProxy: true` 时：`Host` 白名单额外接受 `allowedProxyHosts`；`localOnly` 不再用源地址判定「本机」，写操作只认 admin 权限的设备。
- `trustProxy: false` 时：`allowedProxyHosts` 不参与校验（配了也不生效），行为与改造前一致。
- 代理域名必须是用户自己写的字面量，**不能**取自请求头；域名只要能解析到本机，DNS rebinding 也能借它进来。

## 行为矩阵

| trustProxy | 来源                                    | 读接口 | 写接口（`/data` PUT/POST/DELETE）       |
| ---------- | --------------------------------------- | ------ | --------------------------------------- |
| false      | 回环                                    | 放行   | 放行（PC 本机）                         |
| false      | 本机网卡 IP                             | 放行   | 放行                                    |
| false      | 局域网 + read token                     | 放行   | 403                                     |
| false      | 局域网 + admin token                    | 放行   | 放行                                    |
| **true**   | 任意来源（含回环）                      | 放行   | **必须 admin token**，无 token 一律 403 |
| true       | `Host` 不在本机名 + `allowedProxyHosts` | 403    | 403                                     |

关键点：开启后**回环也不再自动放行写操作**。代理把所有请求都变成回环，若还保留「回环免鉴权」，等于整层失效。PC 直连 + `trustProxy=true` 的组合不推荐。

矩阵只描述 `localOnly`。`hostGuard` 独立生效：`Host` 不在白名单时始终 403，与 `trustProxy` 无关。

## 配套实现

- `isLocalRequest()` 在 `trustProxy=true` 时恒为 false；`appToken()` 仍按回环放行（设计上代理模式读是开放的），写由 `localOnly` 挡住。
- 拒绝文案区分为「只能在运行服务的电脑上操作」与「反向代理已开启：写操作需要使用管理权限的设备（admin token）」。
- CORS 复用 `isAllowedSource(origin, host)` 的同主机比较：代理下 `Origin` 与 `Host` 都是代理域名，天然相等，无需额外白名单。
- 配对码签发（`PairingController`）仍走 `isLocalRequest`，代理模式下远端拿不到配对码——配对要在 NAS 本机完成。

## nginx 参考

```nginx
server {
    listen 443 ssl;
    server_name anime.example.lan;

    client_max_body_size 0;
    proxy_request_buffering off;

    location / {
        proxy_pass https://127.0.0.1:47823;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 3600s;
    }
    location /data/ {
        proxy_pass https://127.0.0.1:47824;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 3600s;
    }
    location /video/ { proxy_pass https://127.0.0.1:47824; proxy_buffering off; }
    location /image/ { proxy_pass https://127.0.0.1:47824; }
}
```

- `proxy_request_buffering off` + `client_max_body_size 0` 是分片上传的前提，否则 nginx 会把分片先落盘再转发。
- SSE（`/data/events`）需要 `proxy_buffering off` 与足够的 `proxy_read_timeout`。
- 事件流与上传的中间件/接口在后续批次实现，配置语义现在已生效。

## 验证

- `pnpm exec vitest run test/server/local-only.test.ts test/server/host-guard.test.ts`：覆盖完整矩阵（回环 + admin/read、代理域名放行与拒绝、`trustProxy=false` 时代理域名仍 403）。
