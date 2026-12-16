# 前端加载失败重试、401 配对接管与连接重载入口

- 日期：2026-12-16
- 模块：web
- 类型：修复

## 背景

移动端（安卓 WebView 壳）没有浏览器刷新按钮，页面失败后无法复位；同时服务端撤销 token 后只弹错误提示，不会主动进入配对页。需要给这三类失败状态明确、可操作的恢复入口：

1. 首屏全量数据（`Series.initialized()`）请求失败；
2. 路由异步组件（分包）下载失败；
3. 任意业务请求返回 401（token 失效/被撤销）。

另外，安卓壳里通过网页 `PairingGate` 重新配对后，新 token 只种在 cookie 中，壳的原生存储还是旧 token，下次启动会把新 cookie 覆盖掉，形成「每次进入都要配对」的循环。

## 改法

- **配对状态拆出独立模块** `web/src/utils/pairingState.ts`：`required / paired / scope` 与 `markUnpaired()` 不再放在 `permission.ts`，避免 `api.ts -> 请求拦截器` 与 `permission -> api/pairing -> api` 循环依赖；`permission.ts` 的对外 API 保持不变。
- **业务 401 接管**：`api.ts` 响应拦截器遇到 HTTP 401 时调用 `markUnpaired()`，并把该请求的错误提示吞掉（配对页已经说明原因），`App.vue` 立即用 `PairingGate` 替换主界面。
- **全量初始化失败状态**：`Series` 增加 `hasInitError`（失败置位、下一次开始加载时清掉），`videoStore` 暴露 `loadFailed`。
- **全局失败层** `web/src/components/common/LoadFailure.vue`：`App.vue` 在「非配对门 + 加载已结束 + 仍未初始化」时显示重试层；重试重新调用 `videoStore.initialize()`。路由分包失败时 `loadingGuard` 设置 `routeLoadFailed`，显示另一条提示并整页重载。
- **网页配对回写原生 token**：`PairingGate.vue` 配对成功后调用桥方法 `updateToken(token)`（新增于 `native/bridge.ts`），再刷新页面。
- **设置页「连接」分组**（仅原生壳可见）：`ConnectionCard.vue` 读取壳保存的服务端地址，提供「切换服务端 / 重新配对」（`openConnect`）与「重新加载页面」（`location.reload()`）。

## 涉及文件

- `web/src/utils/pairingState.ts`、`web/src/utils/permission.ts`
- `web/src/api.ts`
- `web/src/data/series.ts`、`web/src/stores/video.ts`
- `web/src/router/loading.ts`
- `web/src/components/common/LoadFailure.vue`、`web/src/App.vue`
- `web/src/components/common/PairingGate.vue`、`web/src/native/bridge.ts`
- `web/src/components/setting/ConnectionCard.vue`、`web/src/views/setting/connection.vue`、`web/src/views/setting.vue`
- `test/web/route-loading.test.ts`、`test/web/permission.test.ts`、`test/web/native-bridge.test.ts`

## 行为变化与兼容性

- 首屏加载期间仍只显示原来的全局加载遮罩；失败后显示错误层与「重新加载」按钮，成功自动消失。
- 401 后不再逐个弹错，直接显示配对页；重新配对后页面重载，权限状态重新拉取。
- 浏览器环境没有原生桥，「连接」分组不出现；`updateToken` 桥调用失败时静默忽略，不影响网页配对。
- `Series.initialized()` 的既有语义不变：失败不设置 initialized，仍可再次调用重试。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm --filter web build-only` 通过。
- 相关单测 `pnpm exec vitest run test/web/route-loading.test.ts test/web/permission.test.ts test/web/native-bridge.test.ts test/web/api-error.test.ts`：4 个文件 / 54 条用例通过（新增 `loadingGuard` 失败状态、401 切配对页与壳桥 `updateToken/openConnect/serverInfo` 用例）。
- 未做浏览器端视觉走查（错误层与连接页样式仅在构建期校验）。
