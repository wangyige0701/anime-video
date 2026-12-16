# 移动端恢复入口、已配对端口优先与网页配对 token 回写

- 日期：2026-12-16
- 模块：android
- 类型：修复

## 背景

移动端连着暴露了四个问题，其中前三个都对应具体缺陷：

1. 页面某个地方加载失败后无法复位，手机上没有浏览器刷新按钮；
2. 正式服务与开发服务同时启动时，App 连到了开发服务（3020/3021），且页面能打开时没有任何入口切回连接页，只能退出应用、关服务再重启；
3. App 没有重装，重新进入后又要输入配对码；
4. 能否按设备指纹记录已配对设备，让 App 更新后不需要重新配对。

## 根因

### 1. 加载失败没有恢复入口

- `Series.initialized()` 失败后只弹一次 toast，保留 `initialized=false` 并收起遮罩，首页变成空列表；移动端 `GlobalActions` 刷新按钮在窄屏被隐藏，没有重试入口。
- 路由分包下载失败时 `loadingGuard` 只收起遮罩，不提示失败，也没有重新加载入口。
- 页面已经打开、服务端撤销 token 后，业务接口返回 401 只反复弹 toast；`ensurePermission()` 只在挂载时执行一次，不会切到配对页，刷新前一直停在半坏状态。

### 2. 连到开发应用且切不了端口

- `Discovery.probe()` 用 `Map<IP, DiscoveredServer>` 收集结果：正式服务与开发服务在同一台电脑上时来源 IP 相同，后到的应答会覆盖前一个，最终只留下其中一台（端口由 UDP 应答顺序决定）。
- `ConnectActivity.renderResults()` 只要只发现一台服务就自动 `chooseServer`，而 `chooseServer` 不看本机是否已经配对过同一台服务，总是弹出配对卡片——即使本地 token 还有效，也表现得像「重新进入要配对」。
- `MainActivity.onReceivedHttpError()` 把主文档 400..403 一律当成配对失效，直接 `goToConnect(expired=true)`；但 Web 静态服务根本不校验 token，403 更可能是 `hostGuard` 拒绝了 Host（换了地址/端口）。
- 页面正常加载后没有任何返回连接页的原生入口，「切不了端口」只能杀进程碰运气。

### 3. 未重装却再次要求配对码

两条叠加路径：

- **网页侧重新配对没有回写原生 token**：`MainActivity.onCreate()` 每次都用 `DeviceStore.loadToken()` 写一次 WebView cookie。若服务端 token 曾被撤销/配对文件被重置，页面会显示 `PairingGate`，用户在网页里输入新配对码后拿到的 token 只种进了 WebView cookie，壳的 SharedPreferences 仍是旧 token；下次启动 `writeCookie(旧 token)` 把新 cookie 覆盖掉，又回到配对页——每次进入都要重输。
- **配对落盘不可靠**：`DeviceStore.save()` 用异步 `apply()`，且 `TokenCipher.encrypt()` 失败返回 `null` 时仍会被写入（token 实际为空），下一次启动 `loadToken()` 直接解不出 token，被当成未配对。配对后立刻进入主界面，进程若在异步写盘前被回收也会丢。

### 4. 设备指纹免配对（未采用）

- 覆盖安装（同签名）本来就会保留 SharedPreferences 与 Android Keystore 条目，token 不会丢；修好上面的 token 回写与同步落盘后，更新不需要重新配对。
- 卸载重装会清空应用私有数据与 Keystore 密钥，只剩 `ANDROID_ID` 这类设备标识。它不是秘密（同签名应用/部分系统接口可读，可被伪造或采集），一旦作为自动签发长期 token 的依据，就等于一枚**不可轮换的长期口令**：泄露后无法通过更换指纹止损，服务端也无法区分真机与声称同一指纹的客户端，属于安全回退，因此没有实现。
- 若未来要减少「清数据后重新配对」的操作成本，安全方向是电脑端显式确认（设置页一键允许设备重新连接）或基于 Keystore 密钥对的挑战应答（仍不能跨卸载，且必须可按设备撤销），而不是凭客户端自报指纹自动放行。

## 改法

### 安卓壳

| 文件 | 改动 |
| --- | --- |
| `Discovery.kt` | 结果 key 改为 `IP:webPort:apiPort`，同一台电脑上的正式/开发服务都能保留并列出来；同一服务重复应答仍按实例去重 |
| `ConnectActivity.kt` | 保存已配对配置与 token 到字段；发现结果把已配对服务排前并标注「已配对」；只有本机没有任何保存服务端（全新配对）且只发现一台时才自动选中；点击已配对服务或手动输入匹配的服务直接回播放器，不再问配对码；token 失效时直接用保存的地址预填配对卡片，不必等发现；`DeviceStore.save` 失败时不进主界面并提示重试 |
| `MainActivity.kt` | 主文档 4xx 改为展示兜底页（保留重试与重新发现入口），不再误判成配对失效；新增 `openConnectFromPage()`、`currentServerInfo()`、`updateTokenFromPage()` |
| `ServerConfig.kt` | `DeviceStore.save()` 返回是否成功、加密失败或 `commit()` 失败都算失败；新增 `updateToken()`（同样同步提交并校验已有配置） |
| `NativeBridge.kt` | 新增 `updateToken(token)`、`openConnect()`、`serverInfo()` 三个桥方法 |

### 网页侧

- `PairingGate.vue`：配对成功后通过 `updateToken` 把新 token 回写原生壳，再刷新页面。
- `单页加载失败恢复`：`Series` 暴露 `hasInitError`，`App.vue` 用 `LoadFailure` 覆盖层给出重试；路由分包失败由 `routeLoadFailed` 暴露并提示重新加载；业务 401 由请求拦截器调用 `markUnpaired()` 切到配对页。
- 设置页新增「连接」分组（仅原生壳可见）：显示当前服务端地址，提供「切换服务端 / 重新配对」与「重新加载页面」。

## 行为变化与兼容性

- 老版本已配对用户的 SharedPreferences 键名不变；`secure` 缺省仍按 true 处理。
- 更新（覆盖安装）保留配对；卸载重装仍需重新配对（平台限制）。
- 正式/开发服务同时运行时，连接页会同时列出两台（各自端口），已配对的那台在前且标注「已配对」。
- 网页端重新配对成功会同时更新壳内 token，下一次启动不再回配对页。

## 验证

- `pnpm --filter web type-check` 通过。
- `pnpm --filter web build-only` 通过。
- `pnpm exec vitest run test/web/route-loading.test.ts test/web/permission.test.ts test/web/native-bridge.test.ts test/web/api-error.test.ts`：4 个文件 / 54 条用例通过。
- `./gradlew :app:assembleDebug --offline -q`（JDK 21 + Gradle 8.9）编译通过，产出 `android/app/build/outputs/apk/debug/本地动画-debug.apk`。
- **未在真机/模拟器上验证交互**：连接页排序与自动选择、网页配对回写 token 后重启、设置页「连接」切换与重载仍需装机确认。
