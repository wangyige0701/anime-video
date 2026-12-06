# 测试进程禁止出网，避免误调真实 Bangumi / 模型接口

- 日期：2026-12-06
- 模块：shared
- 类型：修复
- 涉及模块：shared、server

## 背景

本机开发时，服务端设置里可能存着真实的 Bangumi 地址与模型凭据。测试默认读同一个应用数据目录，于是一旦有用例走到 `searchSubjects()` 或 `chatJson()`，就会真的发请求——Bangumi 默认地址是 `https://api.bgm.tv`，模型接口更是按 token 计费。当前的用例都靠注入假上游或 mock `requestJsonWithRetry` 规避，但这是「靠自觉」，下一次写测试很容易踩。

## 实现要点

测试里唯一的出网路径是 `requestJson`（`server/src/integrations/http.ts`）。加一道闸门：

- 环境变量 `ANIME_VIDEO_TEST_NO_NETWORK=1` 时，非回环主机一律抛错，错误信息提示「注入假上游或 mock requestJsonWithRetry」；
- 回环（`127.0.0.1` / `localhost` / `::1`）照常放行，用例仍可以在本地起假服务；
- `vitest.config.ts` 的 `test.env` 与 `test/setup.ts` 双重注入：单跑某个测试文件时也不会漏。

不做全局 `fetch` / `http` 打桩：那样会把「测试 HTTP 客户端本身」的用例一并废掉，闸门放在唯一出口更精准。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/src/integrations/http.ts` | 新增 `assertNetworkAllowed()` 并在 `requestJson()` 入口调用 | 唯一出网点统一拦截 |
| `vitest.config.ts`、`test/setup.ts` | 注入 `ANIME_VIDEO_TEST_NO_NETWORK=1` | 配置与单文件兜底 |
| `test/server/http-network-guard.test.ts` | 新增 2 例：外网被拒、回环放行 | 锁住闸门本身 |

## 行为变化与兼容性

- 只影响测试进程（环境变量只在 vitest 下注入），运行时不生效。
- 现有用例不需要改：它们本来就注入了假上游或 mock 了 HTTP 层。
- 需要真实网络的调试仍可手动 `ANIME_VIDEO_TEST_NO_NETWORK=0` 单跑，属于明确选择。

## 验证

- `pnpm exec vitest run test/server/http-network-guard.test.ts`：外网请求被拒、回环假服务正常返回。
- 全量 `pnpm exec vitest run` 通过（闸门没有误伤既有用例）。

## 关联文档

- `AGENTS.md`「常用验证命令」；
- `docs/changes/shared/2026-12-06-test-scope.md`（测试范围约定）。
