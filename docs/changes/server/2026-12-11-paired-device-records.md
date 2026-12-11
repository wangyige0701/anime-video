# 已配对设备记录：配对时间、来源地址、设备名，并可单台撤销

## 需求

原来「已配对设备」只有一个数字（`tokenCount` + `adminTokenCount`），冒出一个不认识的数时
无从判断是哪台、什么时候配的、从哪个地址进来；要换手机只能「全部清除」，其它设备一起被踢下线。

## 数据模型

`StoredToken` 从三个字段扩成一条设备记录：

```ts
interface StoredToken {
	id: string; // 16 位十六进制，与凭据无关
	hash: string; // 仍只存 SHA-256
	createdAt: number;
	lastSeenAt: number;
	scope: PairingScope;
	name: string; // 客户端配对时自报（机型 / 浏览器）
	platform: string; // 系统描述，例如 Android 15
	createdIp: string; // 首次配对的来源地址
	lastIp: string; // 最近一次带该 token 的请求来源
}
```

三个取舍写在这里，避免后来人「优化」掉：

- **id 不能用 `hash`**。`hash` 是凭据的 SHA-256，出现在接口里等于把凭据材料递给前端与日志；
  单独生成 16 位随机 id，撤销时按 id 定位，`hash` 永不出服务端。
- **设备名与 IP 不参与鉴权**。它们只回答「这是哪台、从哪来」。手机 DHCP 续租换 IP 很常见，
  若拿 IP 当校验条件，用户会在某天早上毫无征兆地掉配对；`lastIp` 只是随请求更新的展示字段。
- **IP 取 socket，不取请求头**。`X-Forwarded-For` 由客户端可写，记下来只会误导排查；
  `clientAddress(ctx)` 与 `isLocalRequest()` 共用同一份剥 `::ffff:` 前缀的口径。

## 迁移

升级前的 token 没有 `id`，`ensureState()` 读盘后发现缺失就补一个并落盘一次（不补就没法
「按设备撤销」）。补出来的 id 立即持久化，避免每次读盘都重新生成——那会让列表里的 id 一直变，
点「撤销」时打到一个已经不存在的 id 上。`scope` 缺失仍按只读处理。

## 接口

| 方法与路径 | 权限 | 说明 |
| --- | --- | --- |
| `POST /pair` | 任意（凭配对码） | 入参新增可选 `name` / `platform`，落进设备记录 |
| `GET /pair/devices` | 仅本机 | `{ devices: [...] }`，按配对时间倒序，不含 `hash` |
| `DELETE /pair/devices/:deviceId` | 仅本机 | 只删这一条；不存在 404，格式不对 400 |

`/pair/*` 在 `appToken()` 里整段放行（还没配对时没有 token 可用），所以**本机校验必须写在
控制器里**，与 `/pair/code`、`/pair/reset` 同一套 `isLocalRequest()`。`DELETE` 本身不是
简单请求、`csrf()` 的 `isAllowedSource()` 又挡在前面，跨站页面发不出来。

## 验证

隔离数据目录另起实例，走真实 HTTP：

1. `GET /pair/code` → 只读码，`POST /pair {code, name: "Pixel 7", platform: "Android 15"}`
2. `GET /pair/devices` →
   `{"id":"99bbb2cbfb453c81","name":"Pixel 7","platform":"Android 15","scope":"read","createdIp":"127.0.0.1",...}`
3. 再配一台管理设备 → 列表两条，`admin` 在前
4. `DELETE /pair/devices/<只读那台>` → `{"revoked":true}`，列表只剩管理设备
5. 重复删同一台 → `404 该设备不存在或已被移除`；`DELETE .../xyz` → `400 设备标识格式不正确`
6. 落盘检查：`pairing.json` 里 token 有 `id/name/platform/createdIp/lastIp`，**不含明文 token**

单测 `test/server/pairing.test.ts` 新增 8 例（共 28）：元信息落盘、列表不含哈希、倒序、
单台撤销不影响其它设备与配对码、撤销不存在返回 false、旧记录补 id 且稳定、设备名去控制字符
与截断、来源地址随请求更新但换 IP 不影响 token 有效性。

## 相关但没做

没有实现「设备指纹免配对」。Android 上卸载后仍存活的只有 `ANDROID_ID`，它不是秘密
（同签名密钥的包可读、服务端文件或明文链路上可见），一旦当凭据就是一个**不可轮换**的长期口令，
而配对码是当前唯一「人在这台电脑前」的证明。结论与理由写在 `server/AGENTS.md` 的访问控制一节。
