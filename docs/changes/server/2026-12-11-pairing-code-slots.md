# 配对码按权限分槽：管理码不再被「打开设置页」静默作废

## 现象

刚生成的配对码，在客户端输入却提示「配对码不正确或已过期」，刷新页面后重新显示的码就能用。

## 根因（已复现）

`server/src/pairing/store.ts` 的配对状态只有一个 `code` 槽位：

```ts
interface PairingState {
	code: { value: string; expiresAt: number; scope?: PairingScope } | null;
	tokens: StoredToken[];
}
```

`getPairingCode(ttl, scope)` 在「现有码的 scope 与请求的不一致」时**直接换码并覆盖**。
两个入口恰好会用不同权限取码：

- 设置页「客户端」卡片：`GET /pair/code`（无参数 → `read`）
- 终端：`pnpm server cli pair code --admin`（→ `admin`）

于是「终端里拿到管理码 → 打开设置页看一眼 → 管理码已被替换成只读码」，用户手里那 6 位数字
从此必然失败；页面刷新后显示的是新的只读码，所以「刷新一下又能用」。

隔离环境实测（修复前）：

```
admin 码 743466 → 再取 read 码 325692 → 用 743466 配对 → null（提示不正确或已过期）
```

这条路径是原设计有意为之（一个槽位保证「一串数字只对应一种权限」），但它把「另一个界面的
读取」变成了对当前码的作废操作，用户无法从任何地方感知到码已经被换掉。

## 改法

状态改为按权限分槽，两码并存：

```ts
interface PairingState {
	codes: Partial<Record<PairingScope, StoredCode>>;
	tokens: StoredToken[];
}
```

- `getPairingCode` / `rotatePairingCode` 只读写**自己权限那个槽**；
- `consumePairingCode` 两个槽都查，匹配哪个就消耗哪个并返回它的权限——「一串数字只对应一种权限」
  仍然成立，且消耗一个不影响另一个；
- `freshCode()` 生成时避开另一个槽的现有值：6 位数字碰撞概率百万分之一，但撞上会让同一串数字
  同时代表两种权限，重掷一次即可；
- `revokeTokens()`（面板「清除」与 CLI `pair reset`）清空两个槽；
- `getPairingSummary().codeExpiresAt` 优先报只读码、没有有效只读码才退回管理码，这样 CLI
  `pair status` 说的是「面板上那个码还能用多久」。

**兼容旧文件**：`parseState()` 认得升级前的 `{ code: { value, expiresAt, scope? } }`，按码自带的
`scope` 放回对应槽（没有该字段的老文件按只读）。真实 `pairing.json` 里现在就是这种单槽格式，
升级后可直接读，不需要迁移脚本。

## 验证

- 端到端（隔离数据目录另起实例，真实 HTTP）：
  - 先取管理码 `126094`、再取只读码 `921164`
  - 用管理码配对 → `200`、`scope: "admin"`；用只读码配对 → `200`、`scope: "read"`
  - 修复前第一步会返回「配对码不正确或已过期」
- 单测 `test/server/pairing.test.ts`（20 个用例）：
  - 新增「先取管理码再取只读码，管理码依然可用」（就是用户踩的顺序）
  - 新增「先取只读码再取管理码，只读码依然可用」
  - 新增「旧单槽格式按码自带的权限读入」
  - 原「请求另一种权限时换码」用例按新语义改写（两个码并存、互不顶掉）
  - 原有「另一个进程写入的配对码」「一次只能使用一次」等用例全部保持通过

## 与之相关的另一个现象：重装客户端后掉配对

不是同一处代码，但同一条链上，一并记录：安卓壳的 token 是 WebView 的 HttpOnly cookie，
`AndroidManifest.xml` 里 `allowBackup="false"`，卸载即清空（`CookieManager.flush()` 只保证
落盘，不跨安装）。服务端 `pairing.json` 不受影响——桌面态在 `%LOCALAPPDATA%\Anime Video`，
安装器的 `[UninstallDelete]` 只删 `{app}`。重装后设置页的「已配对设备」数量仍在，只是那台设备
少了凭据，重新配对一次即可。已写入 `server/AGENTS.md`，排查时先看这个数量。
