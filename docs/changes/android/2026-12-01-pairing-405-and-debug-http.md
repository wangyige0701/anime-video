# 配对 405 修复、连接页尺寸修正与 debug 明文通路

- 日期：2026-12-01
- 模块：android
- 类型：修复

## 背景

在 MuMu 上真正点「配对并进入」时暴露了四个问题，都不是"样式"而是"用不了"：

1. **配对请求打到 405**：`PairingClient.pair()` 复用了 `open()`，而 `open()` 把 URL 写死成 `/pair/status`，于是实际发出的是 `POST /pair/status`。服务端只有 `POST /pair/`（`@Controller('/pair')` + `@HttpMethod.Post('/')`），返回 405，界面提示「电脑返回了无法识别的响应（405）」。这条路径此前从未跑通过。
2. **按钮高度只有 32dp**：`matchWrap(top, height)` 的 `height` 是像素，调用处都写 `48`，在 240dpi 上等于 32dp，所有整行按钮都偏矮。
3. **配对卡片被压瘪**：`ScrollView` 开了 `isFillViewport = true`，内容比视口矮时它会用「视口高度」重新测量子布局；配页最后一张卡片因此只拿到剩余空间，输入框与按钮被压成 0 高。
4. **只能连 https，开发态连不上**：壳把 scheme 写死成 `https`，而 dev 服务端是 http（3020/3021），TLS 握手在协议层就断，报 `Unable to parse TLS packet header`。

## 目标与取舍

**405 只改路径，不动封装**：`open()` 增加 `path` 参数，`probe` 走 `/pair/status`、`pair` 走 `/pair/`。

**明文通路严格限定 debug**：
- `ServerConfig` 增加 `secure` 字段，URL 按它拼 scheme；
- `ConnectActivity` 里 `val secure = if (BuildConfig.DEBUG) announcement.secure else true`——发布包无论广播说什么都按 https；
- 手动输入允许 `http://` 前缀，但同样只在 debug 生效，release 直接提示「只支持 https」；
- 明文许可放在 `src/debug/res/xml/network_security_config.xml`，release 用 `src/main` 那份（`cleartextTrafficPermitted=false`）。

**`isFillViewport` 去掉**：它只在"内容比视口矮、又希望撑满"时才需要，本页内容顶对齐，留着只会造成测量陷阱。

**输入框支持 IME「完成」提交**：软键盘弹出后按钮会被顶到可视区外，输完 6 位直接按键盘上的完成键更符合直觉。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `.../PairingClient.kt` | `open()` 增加 `path`；`pair` 走 `/pair/`；`probe`/`pair` 增加 `secure` 参数，明文走 `HttpURLConnection` | 405 + 明文 |
| `.../ServerConfig.kt` | 增加 `secure` 字段与 scheme；持久化 `server.secure` | URL 拼装与重启后保持 |
| `.../ConnectActivity.kt` | `secure` 判定（debug 限定）；手动输入支持 `http://`；`matchWrap(height = dp(48))`；去掉 `isFillViewport`；IME 完成键提交 | 尺寸与交互 |
| `app/src/debug/res/xml/network_security_config.xml` | 新增，允许明文并信任用户证书 | 只在 debug 包生效 |
| `.../PairingClient.kt` | `CertificateException` 与 `SSLException` 分流（上一轮已改文案，这里保持路径正确） | — |

## 实现要点

- `open()` 的返回类型从 `HttpsURLConnection` 降为 `HttpURLConnection`（`HttpsURLConnection` 是它的子类），两种 scheme 共用超时、重定向、缓存配置；https 分支再转型设置 `sslSocketFactory` 与 `hostnameVerifier`。
- `probe(secure = false)` 不做 TLS，返回空指纹，调用方据此展示「明文连接（debug）· 不校验证书」。
- 指纹仍会写进配置（服务端会从证书文件算出它），但明文分支不参与校验；切回 https 时那份指纹仍然可用。
- `matchWrap` 的参数改名为像素语义并在注释里点明，避免再有人传 `48`。

## 行为变化与兼容性

- 发布包：行为不变，仍然只连 https，且明文被网络安全配置挡死（已用 `aapt2 dump xmltree` 核对两个包）。
- debug 包：可以连 dev 态 http 服务，配对后直接进入页面。
- 老配置升级：`server.secure` 缺省为 true，已配对用户不受影响。
- 连接页按钮统一 48dp，配对卡片不再被压扁。

## 验证

- `./gradlew :app:assembleDebug`、`:app:assembleRelease` 均 BUILD SUCCESSFUL。
- `aapt2 dump xmltree`：debug 包 `cleartextTrafficPermitted=true`，release 包 `=false`。
- **端到端跑通**：装到 MuMu 后 `pnpm server cli pair code` 取码 → `adb shell input text` 输入 → 键盘完成键提交 → 服务端 `pair status` 显示「已配对 1 台设备」→ 壳进入 `MainActivity` → `shared_prefs` 里 `server.secure=false`、`host=10.0.2.2`、`webPort=3021`、token 已加密保存 → 宿主机 3021 上有来自模拟器的连接、logcat 无页面加载错误。
- 未做视觉确认：MuMu 该虚拟显示的 `screencap` 全黑，按钮间距与卡片观感仍需目视。

## 关联文档

- `docs/changes/android/2026-12-01-connect-auto-discovery.md`
- `docs/changes/android/2026-12-01-pairing-error-message.md`
- `docs/changes/web/2026-12-01-vite-lan-binding.md`
