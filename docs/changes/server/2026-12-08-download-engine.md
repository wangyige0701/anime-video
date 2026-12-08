# P10①：下载引擎适配器（qBittorrent / aria2）与下载器凭据设置

日期：2026-12-08
类型：功能

## 背景

路线图 P10 的第一批。设计把「真正下载」交给外部下载器（默认用户自己用迅雷 / qB），服务端只做可选适配器：把磁力交出去、问进度、完成后落位。这一批只做「交出去之前」的部分——凭据可配、地址可探测、两个适配器能跑通。

## 做了什么

**共享默认值**（`shared/download-defaults.ts`）

- `DOWNLOAD_ENGINE_KINDS`（`none` / `qbittorrent` / `aria2`）与类型守卫；
- `isAllowedEngineUrl()`：只允许不带路径的 http(s) origin，禁止内嵌 `user:pass@`；**host 不做白名单**（下载器在本机或局域网，钉死不可用）；
- `normalizeEngineUrl()` 与 `engineHostOf()`（日志只记 host）。

**适配器**（`server/src/downloader/`）

- `types.ts`：`add` / `status` / `remove` / `probe` 四件事，`state` 只有三种；
- `qbittorrent.ts`：表单 + SID 会话缓存 30 分钟；加种强制 `autoTMM=false`；登录判定看响应体 `Ok.` 而不是状态码（qB 密码错误是 200 + `Fails.`）；`taskId` 直接用 infohash；
- `aria2.ts`：JSON-RPC，`token:<secret>` 必须是第一个参数；`gid` 作任务标识；错误码 24 翻成「RPC 密钥不正确」；
- `magnet.ts`：只认 40 位 hex 的 `urn:btih`，不隐式转换 base32；
- `index.ts`：按设置构造，未配置返回 `null`（前端据此不渲染按钮）；
- `probe.ts`：`POST /data/settings/download/engine/probe`，会真的登录一次，因此地址/用户名/密码三项一起验。

**设置**（`server/src/settings/store.ts`、`server/src/schema/settings.ts`）

- `download.engine` 四字段进 `AppSettings` / `SettingsPatch` / `SettingsView` / `DEFAULT_SETTINGS` / `normalizeDownload()` 五处；
- 视图只回显 `passwordMasked`（`****` + 尾四位）与 `hasPassword`，明文不出服务端；
- `password` 不 trim（首尾空格可能是密码本身）；补丁缺省 = 不改，`''` = 清空；
- 归一化对脏值兜底：未知 `kind` → `none`，非 http(s) 地址 → 空串（等同未配置）。

**HTTP 基础设施**（`server/src/integrations/http.ts`）

- `JsonRequestOptions.rawBody`：原样发送请求体，且不默认带 `application/json`。qB 只收表单、aria2 的 JSON-RPC 要自己拼 id，两者用 `body` 都会被序列化成 JSON。

**控制器**（`server/controller/SettingsController.ts`）

- 新增 `POST /settings/download/engine/probe`，日志只记 `kind` 与 `host`；
- `changedFields()` 改为递归到叶子：`download.engine.password` 与 `download.engine.url` 不该混成一条 `download.engine`。

## 验证

- `test/server/download-engine.test.ts`（16 例）：磁力解析（大小写、无 xt、base32 拒绝、参数顺序无关）、地址校验（本机 http 放行 / `file:` 与内嵌凭据拒绝）、qB 与 aria2 **对着本地假服务器**跑完整链路（表单字段、`autoTMM`、Cookie、token 位置、进度归一、登录失败、任务被删）；
- `test/server/settings.test.ts` 新增 4 例：默认 `none` 不算已配置、落盘 + 脱敏、密码缺省不改、脏值兜底；
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。

## 未验证

- 真实 qBittorrent 与 aria2 实例（手上没有装这两个的机器）。假服务器覆盖的是请求形状与响应解析，**登录后的真实行为、qB 的 `Fails.` 文案、aria2 的 base32 磁力**都还需要在真环境点一次。
- 跨机下载器（NAS 上的 qB）不支持：`savePath` 是服务端视角的路径，下载器在另一台机器上会指向别处。文档已写明，等真有需求再加前缀映射。
