# 出网请求的 Host 头带上非默认端口

- 日期：2026-12-06
- 模块：server
- 类型：修复

## 问题

`src/integrations/http.ts` 手写 `Host: target.hostname`，丢了端口。默认端口（80/443）没区别，但把 Bangumi 地址配成自建服务（`http://nas:8080`、`https://bgm.example:8443`）时，Host 变成 `nas` 而不是 `nas:8080`：

- 走虚拟主机的 Nginx / Caddy 会把请求判给默认站点，返回 404 或 421；
- 上游若按 Host 做反代路由，同样匹配不到。

Node 的 `http.request` 本来会按 `host` + `port` 自动生成正确的 Host，这里手动写头时反而写窄了。

## 改动

```ts
// 之前
Host: target.hostname;
// 之后
Host: target.host;
```

`URL.host` 在默认端口时等于 `hostname`（`new URL('https://a.com/x').host === 'a.com'`），显式端口时才是 `a.com:8080`，所以对现有配置零影响。代理隧道分支共用同一份 headers，一并修好。

## 验证

- 新增 `test/server/http-client.test.ts` 用例：起一个本地服务，断言收到的 `Host` 是 `127.0.0.1:<port>`（端口是必须带上的部分）；
- `pnpm exec vitest run test/server/http-client.test.ts` 5 例通过，全量 876 例通过。
- 未验证：真实自建 Bangumi 实例（需要一份指向非默认端口的配置）。
