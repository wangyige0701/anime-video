# JSON 响应加 `Cache-Control: no-store`

## 问题

排查「刚生成的配对码输入却提示不正确或已过期」时，先看接口实际返回的响应头：

```
HTTP/1.1 200 OK
Vary: Origin
Content-Type: application/json; charset=utf-8
Content-Length: 151
```

`GET /pair/code` 没有任何缓存指令。配对码 5 分钟就作废，响应里还带着 `expiresAt`：
只要中间任何一层（浏览器启发式缓存、WebView、代理）复用了旧响应，用户看到的就是一个
已经作废的码，而页面自己的倒计时是从 `expiresAt` 算的，看起来完全正常。

这不是本次现象的充分证据（Chromium 对缺少 `Last-Modified` / `Expires` 的响应通常不做
启发式缓存），但「带时效的凭据被缓存」本身是应当显式排除的默认风险——项目里下载路由
已经单点设置了 `no-store`，其余 API 却都靠客户端默认行为。

## 改法

新增 `server/middlewares/no-store.ts`，挂在中间件链最前面：

```ts
app.use(requestLog())
	.use(noStore())   // ← 新增
	.use(error())
	...
```

规则只有一条：`application/json` 且控制器没显式声明过 `Cache-Control` 时，补 `no-store`。

- 放在 `error()` 之外（更外层）：`error()` 会吞掉异常并写 JSON 响应，本中间件的
  `after next` 仍会执行，错误响应也一并带上；
- 只作用于 JSON：静态页、图标、HLS 分片、下载流都不受影响；
- 已显式声明的不覆盖，下载路由的 `no-store` 保持原样。

## 验证

- 实测 `curl -D - http://127.0.0.1:3020/pair/code`：响应头出现 `Cache-Control: no-store`。
- 单测 `test/server/no-store.test.ts`（3 例）：JSON 补头、`text/html` 与 `image/png` 不动、
  已有 `public, max-age=60` 时不覆盖。
