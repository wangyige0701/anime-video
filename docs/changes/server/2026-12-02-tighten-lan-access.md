# 收紧局域网访问：关闭配对不再等于开放，`/data` 写操作只认本机

## 两个洞

### 1. `pairing.enabled = false` 会把服务变成无鉴权的局域网共享

`middlewares/app-token.ts` 原先第一句是：

```ts
if (!config.enabled) {
	return await next();
}
```

这个开关的注释写的是「是否要求局域网设备先配对才能访问接口」。也就是说，用户为了「不想用配对」把它关掉，结果不是「局域网不要求配对」，而是**整个 API 对同网段任何人敞开**——读片库、读视频流、改任意配置。一个安全开关的关闭态反而最危险，这是设计缺陷。

### 2. `/data` 的写操作对已配对设备开放

`localOnly()` 原先只登记了 5 条路径（设置的读写、两个 probe、Bangumi 三段）。而 `/data` 下还有这些写接口：系列标题 / 简介 / 状态 / 上线时间 / 类型 / 图片排序、集与季的标题和排序、系列刷新、合并与拆分、目录配置。

前端在手机上是只读的（`usePcOnly()` 收起入口、`:disabled` 禁用控件），但那只是 UI。手机持有的 token 可以直接 `PUT /data/series/:id/title` 改掉任意片库数据——UI 隐藏和接口拦截是两件事。

## 改法

### `pairing.enabled` 语义收窄为「是否允许局域网访问」

```ts
if (ctx.method === 'OPTIONS' || isLoopbackRequest(ctx)) {
	return await next();
}
if (!__APP_CONFIG__.pairing.enabled) {
	// 状态查询保留：客户端靠它判断「这台机器不用配对」
	if (ctx.path === STATUS_PATH) {
		return await next();
	}
	throw new ApiError(Status.Forbidden, DISABLED_MESSAGE);
}
```

- 关闭后局域网一律 403，**回环照常**，本机使用完全不受影响；
- 关闭后不再签发新 token（`PairingController.pair()` 里加了同样的判断，双层保险）；
- 只放行 `/pair/status`，否则客户端连「到底要不要配对」都判断不了。

配置注释与 `docs/configuration.md` 同步改成「是否允许局域网设备访问」。

### `/data` 下所有非 GET 方法只认本机

```ts
const LOCAL_ONLY_RULES = [
	{ method: 'GET', path: /^\/data\/settings$/ },
	{ method: 'PUT', path: /^\/data\// },
	{ method: 'POST', path: /^\/data\// },
	{ method: 'DELETE', path: /^\/data\// },
];
```

之所以敢一刀切：**`/data` 下没有任何客户端自己产生的写数据**。播放进度、收藏、历史都在设备本地（前端 `storage` 的 IndexedDB，安卓壳走原生 SQLite），服务端只存片库。核对过 `web/src/api/` 的全部写请求——Bangumi 同步、集/季标题排序、系列刷新/合并/字段/图片、设置——没有一个是手机需要的。

`GET /data/**` 仍然全部放行：手机要浏览片库、拉 HLS 播放列表。`GET /data/settings` 是唯一被拦的读接口，因为它回显 AI / Bangumi 配置（密钥脱敏到尾部四位，但 baseUrl、模型、代理、Bangumi 用户名都在）。

新增写接口自动继承这条规则，不需要再逐个登记。

### 判定函数合并到一处

`isLoopbackRequest()` 原先定义在 `app-token.ts`，`isLocalRequest()` 在 `local-only.ts`，各自枚举网卡。现在都放进 `src/security/local-host.ts`（它已经有地址与网卡枚举和缓存），两个中间件改为导入，`local-only.ts` 继续 re-export 以保持既有导入路径。

同时把 `PairingController` 里 4 处 `isLoopbackRequest` 换成 `isLocalRequest`：用内网 IP 打开 PC 页面时也能看到配对码。这不降低安全性——同网段设备无法伪造源地址完成 TCP 握手——修的是「配置能改、配对码看不了」的不一致。

## 验证

单元测试：

- `test/server/app-token.test.ts` 改写「关闭配对全部放行」为「关闭后局域网一律 403（带 token 也不例外）、`POST /pair` 也拒、本机仍放行、`/pair/status` 仍可读」；
- `test/server/local-only.test.ts` 改写「业务数据不受限」为「片库读放行、写全拦」，并覆盖 `PUT /data/directories`、`DELETE /data/series/:id/status`、`POST /data/series/refresh`；
- `test/server/host-guard.test.ts` 10 条不变。

端到端（`tsx app.ts server`，源地址都是回环，只能验证本机不回退）：

| 场景                                          | 结果                                       |
| --------------------------------------------- | ------------------------------------------ |
| `GET /data/series`                            | 200                                        |
| `GET /data/settings`                          | 200                                        |
| `GET /pair/status`                            | `required:true, paired:true, tokenCount:1` |
| `Host: evil.com:3020`                         | 403                                        |
| `PAIRING_ENABLED=false` 后 `GET /data/series` | 200（本机不受影响）                        |
| 同上 `GET /pair/status`                       | `required:false`                           |
| 同上 `POST /pair`                             | 403（不再签发 token）                      |

局域网来源的行为无法在本机伪造源地址验证，由单元测试覆盖。

`tsc -p server/tsconfig.build.json`、`vue-tsc` 通过；全量 `vitest` 全部通过。

## 行为变化

| 场景                                  | 之前             | 现在              |
| ------------------------------------- | ---------------- | ----------------- |
| 关掉 `pairing.enabled` 后的局域网访问 | 无鉴权，全部可用 | 403，只有本机能用 |
| 用内网 IP 打开 PC 页面看配对码        | 403              | 放行              |
| 手机调用 `/data` 写接口（UI 无入口）  | 放行             | 403               |

手机的正常路径（浏览片库、播放、读设置之外的一切 GET）不受影响，因为播放进度与收藏本来就不经服务端。
