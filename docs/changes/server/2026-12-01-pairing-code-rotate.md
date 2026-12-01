# 「重新生成」真正换码：新增 POST /pair/code

- 日期：2026-12-01
- 模块：server
- 类型：修复

## 背景

设置页「设置 → 客户端」面板上点「重新生成」，配对码只会在**刷新页面之后**才变，当场点没有任何效果。

原因：按钮调用的是 `GET /pair/code`，而这个接口的语义是「**查看**当前配对码」——在有效期内必须返回同一个值，因此点击等于重新读了一遍旧码。页面刷新之所以看起来"正常"，是因为码在那期间自然过期了。

## 目标与取舍

**把「看」与「换」拆成两个方法**，而不是给 GET 加 `?refresh=1`：

- `GET /pair/code` 保持幂等语义（有效期内返回同一个码）。这一点很重要——用户在电脑上看到码、正念给手机时，页面刷新或面板轮询不该把它换掉。
- `POST /pair/code` 强制换新，旧码立即作废。有副作用的操作走 POST，语义才清楚。

两者都保留回环校验：配对码仍然只能在运行服务的这台电脑上操作。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/pairing/store.ts` | 新增 `rotatePairingCode(ttlMs)` | 不管旧码剩多久都换新的 |
| `server/controller/PairingController.ts` | 新增 `POST /pair/code` | 与 GET 的幂等语义分开 |
| `web/src/api/pairing.ts` | 新增 `regeneratePairingCode()` | 前端调用入口 |
| `web/src/components/setting/ClientSettingsCard.vue` | 「重新生成」改走 POST，并按成功/失败给出提示 | 原来复用了 `loadCode()` |
| `test/server/pairing.test.ts` | 新增「强制换码后旧码立即失效」 | 回归保护 |

## 实现要点

- `rotatePairingCode()` 与 `getPairingCode()` 共用同一个串行队列与 `ensureState()`，不会与并发请求互相覆盖。
- 换码后 `expiresAt` 重新起算 5 分钟；旧码不是标记失效而是直接覆盖，`consumePairingCode()` 自然拒绝。
- 前端失败时提示「生成失败，请确认是在运行服务的这台电脑上操作」——非回环访问会 403，这条提示直接把原因说清楚。

## 行为变化与兼容性

- 「重新生成」现在点一次换一次，码与倒计时立即刷新。
- `GET /pair/code` 行为不变，桌面面板与 CLI `pair code` 仍复用同一个码。
- 已过期场景：GET 会生成新码（原逻辑），POST 一定生成新码。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm --filter web type-check` 通过。
- 仓库根 `pnpm exec vitest run`：76 文件 / 697 用例通过（新增 1 条）。
- 未做浏览器点击验证（本轮没有重启 web 服务）。

## 关联文档

- `docs/changes/server/2026-12-01-discovery-pairing.md`
- `docs/changes/server/2026-12-01-pairing-cross-process.md`
- `docs/changes/web/2026-12-01-client-settings-card.md`
