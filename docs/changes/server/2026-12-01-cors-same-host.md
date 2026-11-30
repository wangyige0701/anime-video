# CORS 收紧为同主机回显，替换路由级 @Cors()

- 日期：2026-12-01
- 模块：server
- 类型：修复
- 涉及模块：server

## 背景

`@Cors()` 默认 `Access-Control-Allow-Origin: *`，9 个控制器全部套用。写请求有 CSRF 的来源校验挡着（要求「页面主机 == 请求 Host 主机」），但**读请求没有**：`*` 让任意来源都能读取 GET 响应。现代 Chrome 的 Private Network Access 会拦"公网页面 → 内网地址"，但 Firefox / Safari 与旧版本不能依赖，等于把片库列表暴露给任何能让用户打开一个页面的站点。

装饰器本身也解不了这个问题：`@Cors(origin)` 只能写死一个 origin，而这里要同时支持 `localhost`、局域网 IP 与开发端口 5173，只能按请求动态回显。

## 目标与取舍

- 新增 `server/middlewares/cors.ts`，在路由之前统一处理，**只回显与 API 同主机的来源**。
- 判定复用 CSRF 已有的 `isAllowedSource(origin, host)`，两层保持同一个答案：能读到响应的来源，恰好就是能发起写请求的来源。端口白名单（web / dev / API / 80 / 443）与回环互认规则也随之复用，不再有第二套。
- 预检（带 `Origin` 的 `OPTIONS`）直接 204 + 方法/头/`Max-Age`，请求头按浏览器声明的回显，`x-csrf-token` 这类自定义头不受影响。
- 来源不合法时不回任何 CORS 头，也不提前响应：继续走 CSRF，由它给出 403 与原因，避免"静默 404"让问题难查。
- 中间件放在 `csrf()` 之前，被拒绝的响应也带来源头，浏览器才能读到失败原因。
- 移除 9 个控制器上的 `@Cors()`，避免两套规则并存；`server/AGENTS.md` 同步改为"新增控制器默认受保护，不要再写 `@Cors()`"。

## 涉及文件

| 文件                             | 改动                                       |
| -------------------------------- | ------------------------------------------ |
| `server/middlewares/cors.ts`     | 新增：同主机回显、预检 204、`Vary: Origin` |
| `server/cli/server.ts`           | 中间件链注册 `cors()`（在 `csrf()` 之前）  |
| `server/controller/*.ts`（9 个） | 移除 `@Cors()` 及其导入                    |
| `test/server/cors.test.ts`       | 新增 7 条用例                              |
| `server/AGENTS.md`               | 装饰器约定改为不写 `@Cors()`               |

## 行为变化与兼容性

- 正常访问（`localhost:3001 → :3000`、`局域网IP:3001 → :3000`、开发 `localhost:5173 → :3000`）行为不变，浏览器仍能读到响应。
- 跨站页面不再能读 GET 响应；写请求本来就会被 CSRF 403，现在连 CORS 头也没有。
- `Vary: Origin` 补上了：`/video` 与 `/image` 带 `Cache-Control: public, max-age=3600`，不区分来源就会把上一个来源的响应头缓存给下一个。
- 去掉装饰器后 `OPTIONS` 不再由 `router.options()` 处理，统一由中间件应答；非预检的 `OPTIONS`（无 `Origin`）会落到 `allowedMethods()`，返回 405，浏览器不会发出这种请求。
- 无 `Origin` 的客户端（curl、脚本）不受影响，仍需 CSRF 令牌做写操作。

## 验证

- `pnpm --filter server exec tsc -p tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm --filter web type-check` 通过。
- `pnpm exec vitest run`：67 个测试文件、626 条用例全部通过（新增 7 条）。
- `pnpm --filter web build` 通过。

## 关联文档

- `server/AGENTS.md`「装饰器控制器」
- `docs/android-shell-analysis.md`「CORS 收紧」
