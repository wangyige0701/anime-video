# 响应状态码与 ctx 辅助方法对齐

- 日期：2026-12-08
- 模块：server
- 类型：重构
- 涉及模块：server、shared

## 背景

`shared/http-status.ts` 的 `Status` 是服务端唯一的状态码来源，koa 上下文上的 `ctx.Success()` / `ctx.Failed()` 由 `middlewares/response.ts` 注入、由 `server/koa-response.d.ts` 声明。P6–P8 期间陆续加了 409、410、429、503、504、507，但只用于 `ApiError`，上下文辅助方法与声明没有跟上：新增业务场景想返回 409/429 时只能自己写 `ctx.status = 409`，与统一信封脱节。

另外有两类「自己组装响应」：

- `decorators/validate.ts` 与 `controller/DirectoryController.ts` 用 `new ApiError(Status.Failed, new Response(null, Status.Failed, false, message))` 拼信封。`error()` 中间件先写 `ctx.type = 'text/plain'` 再塞对象，koa 会把对象序列化成 JSON 却保留 `text/plain`，而前端 `getPlainErrorMessage()` 只认字符串响应体，校验失败原因最终退化成「请求失败（HTTP 400）」。
- `EventsController`、`middlewares/cors.ts`、`middlewares/error.ts`、`src/download/route.ts` 里散着 `200` / `204` / `500` / `404` / `405` 字面量。

## 目标与取舍

状态码的「枚举值 → ctx 方法 → 类型声明」三处必须一起长，且漏改要能在测试阶段被发现，不能靠人记。

考虑过的方案：

| 方案                                                  | 取舍                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 每个状态码手写一段 `ctx.Xxx = (data, message) => ...` | 现状。14 个码就是 14 段复制，新增时容易只改枚举                                                  |
| 按 `Status` 枚举全量自动生成 camelCase 方法           | 204/405 这类协议码套 JSON 信封会被 koa 丢掉响应体，且方法名与 HTTP 语义不总对应                  |
| **显式表 `RESPONSE_HELPERS` + 遍历注入**（当前）      | 只收带信封的状态码，新增仍是一次显式登记；`success` 由状态码推导，去掉调用方多传一个布尔值的空间 |

错误通道保持 `text/plain` 的业务原因，不改成 JSON 信封：前端 `getPlainErrorMessage()` 就是这个约定，改成信封要同时重做前端所有错误提示，收益只在「更整齐」。

## 涉及文件

| 文件                                       | 改动                                                                                               | 原因                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `shared/http-status.ts`                    | 增加 `NoContent = 204`、`MethodNotAllowed = 405`                                                   | 覆盖 cors 预检与下载路由的字面量                         |
| `server/middlewares/response.ts`           | 新增 `RESPONSE_HELPERS` 表，遍历注入；`success` 由状态码推导                                       | 消除 8 段重复赋值，补齐 6 个缺失方法                     |
| `server/koa-response.d.ts`                 | 声明 Conflict / Gone / TooManyRequests / ServiceUnavailable / GatewayTimeout / InsufficientStorage | 与注入清单对齐                                           |
| `server/src/error/index.ts`                | 字符串 `body` 缺省充当 `message`                                                                   | 日志里不再只剩 `"Server Error"`                          |
| `server/decorators/validate.ts`            | 改为 `new ApiError(Status.Failed, message)`                                                        | 校验失败原因恢复可见；不再自拼信封                       |
| `server/controller/DirectoryController.ts` | `badDirectoryRequest()` 改为 `new ApiError(Status.Failed, message)`                                | 同上                                                     |
| `server/controller/EventsController.ts`    | SSE 的 `200` 改 `Status.Success`                                                                   | 不写字面量                                               |
| `server/middlewares/{cors,error}.ts`       | `204` / `500` 改枚举                                                                               | 不写字面量                                               |
| `server/src/download/route.ts`             | `200` / `404` / `405` 改枚举                                                                       | 同上；跑在 web 服务上，无 `response()`，只换常量不套信封 |
| `test/server/response-helper.test.ts`      | 新增 6 例                                                                                          | 锁住注入契约与防漂移                                     |
| `server/AGENTS.md`                         | 「中间件顺序」「装饰器控制器」补充约定                                                             | 让规则可执行                                             |

## 实现要点

- `RESPONSE_HELPERS` 覆盖 200、400、401、403、404、409、410、429、500、502、503、504、507；204 与 405 写进测试的 `PROTOCOL_ONLY` 并注明「无 JSON 响应体」。
- `createResponseHelper(ctx, code)` 闭包写 `ctx.status = code` 并返回 `Response` 实例，路由层拿返回值直接赋给 `ctx.body`；`message` 缺省取 `statuses.message[code]`，取不到回落 `HTTP <code>`。
- `Ok` / `BadRequest` 保留为别名，语义不变。
- 防漂移门禁写在测试里：枚举未覆盖的状态码、`koa-response.d.ts` 声明与 `RESPONSE_HELPERS` 不一致，都直接失败。

## 行为变化与兼容性

- 校验失败（400）的响应体从「`text/plain` 里装 JSON」变回纯文本原因，前端能展示具体字段与问题；这是修复，不是破坏。
- 失败响应的 `ctx.status` 与信封 `code` 仍由同一个 `Status` 决定，外部调用方看到的码不变。
- `Response` 嵌套剥一层的语义保留（`ctx.Success(ctx.Success(dto))` 只剥一层），`types/response.d.ts` 的条件类型不受影响。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run test/server/response-helper.test.ts` 6 例通过：状态码写入、缺省参数、别名、嵌套剥层、枚举归属、d.ts 声明一致性。

## 关联文档

- `server/AGENTS.md`「请求处理架构 → 中间件顺序」「装饰器控制器」
- `web/src/utils/apiError.ts` 的通道约定（错误响应体是纯文本）
