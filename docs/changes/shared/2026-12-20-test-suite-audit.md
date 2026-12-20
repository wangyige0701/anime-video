# 单测夹具类型修正与前端工具用例补缺

- 日期：2026-12-20
- 模块：shared
- 类型：修复
- 涉及模块：server、web

## 背景

完整复查时用一份临时测试 TypeScript 配置检查 `test/` 与 `server/test/`，累计报出 60 余处真实类型错误。根因是测试目录从未进入正式类型检查范围：`server/tsconfig.json` 排除了 `../test`，`web/tsconfig.app.json` 只包含 `src`，而 `vitest` 只经 esbuild 转译、不执行类型检查，于是夹具字段与真实契约长期漂移，甚至出现测试写错枚举仍能通过的情况。

其中 `test/web/route-transition.test.ts` 使用不存在的 `WebRoute.SETTING`（真实枚举是 `WebRoute.Setting`），运行时得到 `undefined`，`resolveRouteTransitionName` 因匹配不到 `to.name` 回退到 path 分支，用例只是偶然通过；夹具缺字段/多出不存在字段的错误则集中在 `LocalSeasonInput`、`BangumiPreviewSeason`、`BangumiMatchSeason`、`BangumiCurrentSnapshot`、`SettingsView`、`SeriesIndexItem` 等类型。

同时核对前端未覆盖的可测逻辑，发现三处核心行为完全没有用例：

- `web/src/utils/uploadSessions.ts`：未完成上传的内存登记表，键决定续传能否找回同一会话；
- `web/src/player/platform/brightness.ts`：原生壳亮度读取/设置与浏览器回退；
- `web/src/utils/shimmer.ts`：全局流光相位与样式变量回退。

## 目标与取舍

- 只改测试夹具、导入与错误枚举，不放宽任何源码类型、不用 `as any` 吞掉缺失字段；夹具以真实类型定义为准补齐必填字段，删除 `PreviewResult` 不存在的 `series` 字段与 `snapshot().series` 中不存在的展示字段。
- `test/server/http-*.test.ts` 的 `AddressInfo` 改为从 `node:net` 导入；`listen.test.ts` 按 HTTP/HTTPS 分别使用对应请求选项类型；CORS/CSRF 测试的假上下文显式断言为 Koa `Context`。
- 临时测试配置仅用于本轮核对，不入库、不改变「类型检查只覆盖项目源码」的既有约定。
- 新增用例直接锁定实际语义，不改造被测模块：
  - 上传登记表覆盖键组成（季、目标集、文件名、大小）、同名不同大小隔离、不同换源目标集隔离、覆盖/忘记/清空；测试实际引用 `clearPendingUploads()`，该辅助导出因此保留。
  - 亮度适配覆盖无桥/无 setter 判定、读取值夹在 0..1、壳失败/非有限数/非 JSON/异常统一返回 `null`、设置原样传参（含 `-1` 交还系统）与失败返回 `false`。
  - 流光相位覆盖缺省 1.8s 周期、秒/毫秒单位、空白裁剪、非法值回退、负延迟取模，以及周期只读一次样式变量。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `server/test/fixtures/logger-process.ts` | `globalThis.__APP_CONFIG__ = config` 改为 `Object.assign` | 全局声明为 `const`，不能直接赋值，改为与 `test/setup.ts` 一致 |
| `server/test/library.test.ts`、`server/test/video.test.ts` | 夹具补 `mainSeasonId`、`date` 元组类型；`controllerContext` 返回值容器显式类型 | 对齐 `SeriesStoreStruct` / 控制器上下文实际形状 |
| `test/server/*.test.ts` | 补齐 `LocalSeasonInput`、`BangumiEpisode`、`PreviewSeason`、`PreviewSubject`、`OfficialEpisode` 等必填字段；修正 `AddressInfo` 导入、HTTPS 请求选项、CORS/CSRF 上下文类型；删除 `PreviewResult` 上不存在的 `series` | 夹具与真实类型契约一致，测试意图不依赖非法字段 |
| `test/web/bangumi-image-pick.test.ts`、`test/web/bangumi-sync.test.ts`、`test/web/season-bangumi-sync.test.ts`、`test/web/settings-patch.test.ts`、`test/web/entries.test.ts`、`test/web/native-bridge.test.ts`、`test/web/route-transition.test.ts` | 补齐预览季/集、候选季、快照、设置视图与系列摘要夹具；原生桥桩补 `platform` / `appVersion`；`WebRoute.SETTING` 改为 `WebRoute.Setting` | 夹具字段完整、真实枚举生效 |
| `test/web/upload-sessions.test.ts` | 新增上传会话记忆用例 | 之前无覆盖，续传依赖键正确性 |
| `test/web/brightness.test.ts` | 新增亮度适配用例 | 之前无覆盖，夹取与失败回退关系到画面是否变黑 |
| `test/web/shimmer.test.ts` | 新增流光相位用例 | 之前无覆盖，周期回退与全局时钟决定占位是否同步 |

## 行为变化与兼容性

仅测试与文档改动，生产行为、接口与数据格式不变。测试套件由 169 个文件 / 1624 项增至 172 个文件 / 1646 项。

## 验证

- 临时测试配置（继承 `server/tsconfig.json`，补 `~server` / `~web` / `~shared` / `~types` / `@` 与 `koa` / `element-plus` 解析，包含 `test/**`、`server/test/**` 与 `web/**/*.d.ts`）执行 `pnpm exec tsc -p .tmp/tsconfig.tests.json --skipLibCheck --noEmit`：0 错误。
- `pnpm exec vitest run`：172 个测试文件、1646 项全部通过。
- `pnpm exec tsc --noEmit -p server/tsconfig.json --skipLibCheck`、`pnpm --filter web type-check`、`node scripts/check-undefined.mjs`、`node scripts/check-vue-tags.mjs` 通过。

## 关联文档

- `AGENTS.md`「类型检查范围（强制）」「测试用例要求（强制）」
- `web/AGENTS.md`「验证要求」
