# 季/集详情接口返回空对象：补上 `getValue()` 的 await

## 背景

真库迁移后启动服务抽查，`GET /data/season/:seasonId` 与 `GET /data/episode/:episodeId` 都返回 `{"data":{},"code":200}`，而同一条季在 `GET /data/seasons/:seriesId` 里数据完整。

## 原因

`Entity.getValue()` 是异步方法（v2 重构后要读库前缀、蓄水池与派生字段），两个详情端点在 `ctx.Success()` 里直接传了 `season.getValue()` / `episode.getValue()`，没有 `await`。`ctx.Success` 收到 Promise 后按 JSON 序列化，Promise 没有可枚举属性，于是响应体是 `{}`——状态码 200，问题被掩盖。列表端点因为写在 `Promise.all(...)` 里，反而是对的。

## 改动

- `server/controller/SeasonController.ts`、`server/controller/EpisodeController.ts`：`ctx.Success(await season.getValue())`、`ctx.Success(await episode.getValue())`，并留注释说明「不 await 会序列化成 `{}`」。
- `server/test/video.test.ts`：新增用例，用最小 `ctx` 截获 `Success` 实参，断言拿到的是已解析 DTO（含 `id` / `seriesId`）而不是 Promise。控制器方法由装饰器包了一层参数注入，测试的假 ctx 要带 `params`。

## 验证

- `pnpm exec vitest run server/test/video.test.ts`：15 个用例通过（新增 1 个）。
- 真库服务重启后：`GET /data/season/:id` 返回 14 个字段且 `seriesId` 正确；`GET /data/episode/:id` 返回 7 个字段。

## 备注

这是重构后只靠类型检查发现不了的错误（`Success(any)` 不做 await 校验），真实请求一打就现形。后续若再加详情端点，统一写 `ctx.Success(await entity.getValue())`。
