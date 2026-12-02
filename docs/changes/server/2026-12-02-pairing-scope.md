# 配对码分权：管理码让局域网设备获得管理权限

## 为什么需要

上一轮把 `/data` 的写操作收归本机后，出现一个无解的场景：**服务部署在 NAS / 无头服务器上**。那台机器没有浏览器，`isLocalRequest()` 永远只认它自己，于是局域网里没有任何设备能改片库——管理功能整体不可用。

而"按网段信任"不能选：家里蹭 WiFi 的设备和自己的 PC 通常在同一网段，放开网段等于把上一轮刚堵的口子重新打开。

## 方案：权限跟着配对码走

设备权限不是由它的网络位置决定，也不是由它自己声明，而是**由它用哪个配对码配对决定**：

```bash
pnpm server cli pair code            # 只读码：浏览、播放、读接口
pnpm server cli pair code --admin    # 管理码：额外允许修改片库与配置
```

客户端提交的只是 6 位数字，`POST /pair` 不接受任何权限参数，因此同网段的人即使能访问接口，也拿不到管理权。

### 数据与 API

- `shared/pairing.ts` 新增 `PairingScope = 'read' | 'admin'`，CLI、服务端、前端共用。
- `pairing.json` 的 `code` 与 `tokens` 各自多一个 `scope` 字段。**缺省按只读**：升级前的 token 没有这个字段，而那些都是"局域网只能看"时期的产物，不能因为字段缺失被当成管理员。
- `consumePairingCode()` 返回值从 `boolean` 改为 `PairingScope | null`——配对码携带权限，签发 token 时直接继承。
- `verifyToken()` 保留（布尔语义），新增 `verifyTokenScope()` 返回权限。两者共用内部的 `lookupToken()`，避免重复实现比对逻辑。
- `getPairingSummary()` 增加 `adminTokenCount`，`pair status` 与设置页能显示"几台设备能改数据"。

### 权限的传递

`appToken()` 校验通过后把权限写进 `ctx.state.pairingScope`（类型扩展在 `server/koa-pairing.d.ts`），`localOnly()` 直接读它，不再重复查一次 token。新增一个中间件要判断权限时，也用这个字段。

### 一处必须处理的歧义

同一个屏幕上显示的配对码只能对应一种权限。`getPairingCode(ttl, scope)` 在现有码的权限与请求的不一致时**强制换码**，否则会出现"看着是只读码，实际配出来是管理员"这种没法自查的状态。

### 提示文案

只读设备点编辑会收到 403。原先的文案是"该功能只能在运行服务的电脑上操作"——在 NAS 场景下这句是误导（它本来就在电脑上）。现在按权限区分：

> 本设备是只读权限：请用管理码（`pnpm server cli pair code --admin`）重新配对后再操作

## 前端

- `PairingStatusView` 增加 `scope` 与 `adminTokenCount`；`/pair/status` 对非本机返回自己的 `scope`。
- 设置页「已配对设备」显示为 `3 台（管理 1）`，配对码字段的说明补上管理码的用法。

`usePcOnly()` 没有动：它按设备形态（UA / 触屏）判断是否渲染编辑入口，与权限是两件事。只读设备上入口仍会出现，点击后由服务端给出上面那句提示。要让入口跟着权限隐藏，需要引入一个权限 store 并改所有 `pcOnly` 的调用点，属于独立的 UI 改动。

## 验证

单元测试（新增 7 条）：

| 用例                     | 断言                                                          |
| ------------------------ | ------------------------------------------------------------- |
| 默认签发                 | `issueToken()` 的 `scope` 与 `verifyTokenScope` 都是 `read`   |
| 管理 token               | `issueToken('admin')` → `admin`，`adminTokenCount` 为 1       |
| 无效 token               | 返回 `null`，不是"默认只读"                                   |
| 旧 token 无 `scope`      | 按 `read` 处理                                                |
| 码携带权限               | `rotatePairingCode(ttl,'admin')` 消耗后返回 `admin`           |
| 权限不同则换码           | 只读码在请求管理码后失效                                      |
| `localOnly` 放行管理设备 | `scope='admin'` 的局域网请求放行写操作，`scope='read'` 仍 403 |

端到端（临时数据目录 + `tsx app.ts server`）：

```
$ pnpm server cli pair code --admin
配对码  049892
权限    管理（可修改片库与配置）

$ curl -X POST /pair -d '{"code":"049892"}'
{"data":{"token":"OBdplQsf…","header":"x-app-token","scope":"admin"}}

$ cat pairing.json → tokens: ['admin', 'read']
```

`/pair/status` 在本机恒返回 `scope: "admin"`（本机不需要 token），局域网设备的权限由 token 决定，这部分靠单测覆盖——单机无法伪造非回环源地址。

`tsc -p server/tsconfig.build.json`、`vue-tsc` 通过；全量 `vitest` 80 文件 / 743 用例通过。

## 升级影响

- 已配对设备（手机、旧 PC）升级后**仍是只读**，行为不变；
- 本机访问不受影响；
- 需要在另一台电脑上管理时，用 `pair code --admin` 重新配对该电脑一次（会新增一个管理 token，旧的只读 token 依然有效，可在设置页用「清除」一并作废）。
