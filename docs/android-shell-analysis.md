# 安卓客户端方案分析（WebView 直连内网服务）

> 形态：**服务全部跑在 PC 上，手机只装一个极薄的 WebView 壳，通过内网 HTTPS 直连**，APK 由 PC 的服务分发。不涉及本地服务、不涉及转封装、不涉及离线资源。
>
> 本轮定下的三件事：**不做端口反代**（两个端口挂同一张证书）、**不用主机名也不用 DNS**（直接用 IP，IP 变了用 `cert renew` 重签）、**下载先交给系统**（壳不承担安装）。

## 一、拓扑

```text
PC（服务端）
├── web     0.0.0.0:47823  静态站（HTTPS，内网 CA 签发）
├── server  0.0.0.0:47824  Koa API + hls.node（HTTPS，同一张证书）
├── udp     0.0.0.0:47825  发现广播：应用名、IP、端口、证书指纹、版本
└── www/download/          app.apk + app-version.json + 下载页

手机（壳）
├── 发现 → 证书指纹校验 → 配对 → 打开 https://<PC的IP>:47823
└── WebView + 原生桥（剪贴板截图、SQLite、版本上报）
```

页面从 47823 加载，接口与分片走 47824。两端都是 HTTPS、同一张证书，因此没有混合内容拦截，也不需要把接口换成同源地址。

### 端口选型

| 端口          | 用途         | 为什么避开常见的那个                                                                    |
| ------------- | ------------ | --------------------------------------------------------------------------------------- |
| **47823/tcp** | web（HTTPS） | 不用 443（要管理员/被占用）、8443 与 3443（代理与开发工具常抢）、3001（本项目开发端口） |
| **47824/tcp** | API（HTTPS） | 不用 3000（Node/Next/Vite 等默认端口，撞车率极高）、8080（代理）                        |
| **47825/udp** | 发现广播     | 与上面连号，防火墙规则只写一段；UDP 与 TCP 端口空间独立，不会互相占用                   |

选号原则：落在已注册区间（1024–49151）内、避开 49152 以上的临时端口段（系统可能已经分配给某个出站连接）、避开所有主流开发与代理端口、三者连号便于记忆与放行。

**47825 不是第三个服务进程**，它是 API 进程里的一个 `dgram` UDP socket：`server.start()` 在 HTTP `listen` 成功后 `bind` 到 `0.0.0.0:47825`，`stop()` 时 `close()`。理由有三条：

- 发现要回答的只有四件事——应用名、IP、两个端口、证书指纹，全是配置与证书文件里已有的值，`200` 字节的回复不值得单开一个 Node 进程（常驻 30–50MB，且 `server/cli/manager/protocol.ts` 的 `serviceNames` 目前只有 `server`/`web`，加第三个要连带改协议、启动超时、重启计数）；
- 生命周期语义正好：API 停了就该发现不到，而不是"发现得到一个连不上的地址"；
- UDP 端口被占用时同样**启动即失败**，与 TCP 一致——否则会出现"API 起来了、手机却永远发现不到"的半死状态。

回复只发给探测包的来源地址，且必须先匹配探测包里的固定 magic 串再回，不做广播应答，避免变成同网段可被利用的放大响应器。

**端口被占用时不要自动换端口**：换了端口，浏览器访问的地址就变了，用户手里那个 `https://<IP>:47823` 会连到别人家的服务上去——那才是真正的"证书失效"（证书本身没问题，是连错了服务）。正确做法是启动即失败，明确报"47823 已被 <进程> 占用，请在配置里改端口"，不做静默回退。

## 二、体积

| 组成                                                      | 估算          |
| --------------------------------------------------------- | ------------- |
| Kotlin 壳（单 Activity + WebView + 发现/配对页 + 错误页） | 1–1.8 MB      |
| SQLite（用系统 `android.database.sqlite`，不引 Room）     | 0             |
| 无前端产物、无 Media3、无 Node、无 FFmpeg                 | 0             |
| **合计**                                                  | **约 1–2 MB** |

## 三、播放能否直接复用

**能，播放代码一行不用改。**

- hls.js 在 Android WebView（Chromium）里可用，MSE 支持 H.264/AAC 的 TS 分片；
- m3u8 内部是相对 URI（`media.m3u8`、`<id>.ts`、`<stream>/subtitle.m3u8`），跟着播放列表地址走，换主机不影响生成逻辑；
- 服务端 remux 主视频流是 **copy**，不重编码，码率/分辨率/时间戳与桌面一致；
- HTTPS 让页面进入安全上下文，`navigator.wakeLock` 随之可用，常亮不必全靠原生。

**唯一真实的播放风险是 HEVC。** remux 不转码，HEVC 片源进 TS 仍是 HEVC，而 Android WebView 的 MSE 对 HEVC 的支持取决于机型 `MediaCodec` 与 ROM 定制：轻则 `isTypeSupported` 为 false，重则只有声音没有画面。H.264/AAC 没有这个问题。验证方法：手机浏览器直接打开地址播一集，能播则壳不必做任何额外处理。

## 四、证书：签发与注册都由命令触发

**签发、续签、信任注册是三件事，全部由显式命令触发，启动与构建阶段都不碰证书。**

理由：证书是这台机器的一份状态。构建产物里不该带着证书；启动时静默生成会让「手机上信任过的那一套」在某个升级后被悄悄替换；而每次打包都签一次更是纯粹的浪费。

唯一的例外是安装版（`ANIME_VIDEO_DESKTOP=1`）执行 `start` / `restart`：CA 与服务器证书都不存在时，会在启动 worker 之前补签一次（`server/cli/ensure-certificates.ts`）。它仍是显式触发（用户点了「启动服务」），且只补缺失、不碰已有，因此不会造成上面的替换问题；信任注册依然要手动 `cert install`。

```text
pnpm server cli cert status      # 文件、SAN、有效期、系统信任
pnpm server cli cert create      # 首次签发（CA + 服务器证书）
pnpm server cli cert renew       # 按当前网卡地址重签服务器证书
pnpm server cli cert install     # 把 CA 注册到当前用户根存储
pnpm server cli cert remove      # 从当前用户根存储移除
```

- CA 10 年、服务器证书 90 天：**轮换节奏必须分开**。换 CA 等于所有设备重新信任，续签服务器证书对客户端完全无感；
- 服务器证书 SAN 写 `localhost`、`127.0.0.1`、`::1` 加**当前所有网卡的 IPv4**；IP 变了执行一次 `cert renew` 即可；
- `create` 缺什么补什么，四个文件齐全时直接报错；`--force` 只重签服务器证书，`--new-ca` 连 CA 一起重建；
- **一张证书覆盖两个端口**：证书里不包含端口，47823 与 47824 共用同一份 key/cert；
- 纯 JS 生成（`@peculiar/x509` + Node WebCrypto），不依赖系统 openssl（Windows 没有预装，`certutil` 也签不出证书）；
- 启动时只读证书，读不到就报错并给出上面的命令，不静默生成；
- PC 自己访问 `https://localhost:47823`，手机访问 `https://<IP>:47823`，两个地址都在 SAN 里，**PC 不用改 hosts**。

### 手动注册与删除的可行性

| 侧                   | 能做什么                       | 说明                                                                                                                                                                                               |
| -------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PC（当前用户根存储） | 注册 / 删除 / 读取状态         | `certutil -addstore -user Root ca.crt`、`certutil -delstore -user Root <thumbprint>`、`certutil -store -user Root <thumbprint>`。**都不需要管理员**，装的是当前用户，不影响其它账号与系统          |
| GUI（GPUI 面板）     | 签发 / 续签 / 注册 / 移除按钮  | 按 `desktop/AGENTS.md` 的约定，面板只调 server CLI、不自己动状态。`cert status\|create\|renew\|install\|remove` 已就绪并支持 `--json`，面板直接调用并展示，不需要给 Rust 加证书库依赖              |
| APK                  | 查看内置 CA、更新 CA、清除配对 | **移动端不注册系统证书**：CA 是打包进 APK、由 `network-security-config` 信任的。所以"证书管理"在手机上语义不同——"删除"= 清除已配对 token 并回配对页，"更新"= 服务器换 CA 后导入新 CA 重签 APK 配置 |

风险与边界：

- 删除当前用户根证书后，正在访问的页面下一次握手就会失败；Windows 还会缓存 SSL 会话，可能延迟几秒到几十秒才断，提示里要写清"需要重新注册或改用 HTTP 调试"。
- 组策略/公司管控机器上 `addstore` 与 `delstore` 都可能被拒（返回非零），必须把 stderr 原样展示，不要吞成"操作失败"。
- Firefox 不走系统存储，注册后仍可能报警告；需要在提示里给一句 `security.enterprise_roots.enabled` 的说明，或干脆只推荐 Edge/Chrome。
- 状态回读就是 `certutil -store` 的结果，不要另存"已安装"标记位——用户手动删了标记位就会撒谎。

## 五、为什么不做端口反代

反代的本质是让 web 服务当唯一入口，把 `/data`、`/image`、`/video` 开头的请求原样转发到 API 端口。它的收益只有三条：只暴露一个端口、页面与接口同源（免 CORS）、以后加鉴权只改一处。

**但这些收益在这里要么不需要、要么有更便宜的拿法：**

| 反代想解决的问题                     | 现状                      | 不反代的解法                              |
| ------------------------------------ | ------------------------- | ----------------------------------------- |
| 混合内容（https 页面请求 http 分片） | 页面 https、分片 http     | 两个端口挂同一张证书，两端都是 https      |
| CORS / 预检                          | 当前是 `*`，需要收紧      | 换成"同主机才回 ACAO"的中间件，与反代无关 |
| 防火墙只开一个口                     | 打包脚本/安装器加规则即可 | 两条规则，一次性成本                      |
| 统一鉴权                             | 目前无鉴权                | 配对 token 校验本来就该在 API 侧做        |

**而反代要付的代价是路由命名空间被共享。** 反代按路径前缀匹配，前缀与 SPA 路由、静态资源共用一个空间：

| 来源     | 现有路径                                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| SPA 页面 | `/`、`/collect`、`/history`、`/search/:keyword`、`/setting`、`/setting/{ai,appearance,bangumi,player}`、`/:seriesId(32位hex)/:name` |
| API      | `/video`、`/data`、`/image`                                                                                                         |
| 静态     | `/assets/*`、`/favicon.ico`、`/download/*`                                                                                          |

目前**没有交集**（SPA 的一级路径是 collect / history / search / setting，API 是 video / data / image）。但一旦反代生效，以后新增一个页面路由就必须先检查会不会撞上 API 前缀；而 `/:seriesId(32位hex)/:name` 这种捕获路由的存在，让"撞车"的判定不能只看字面，还得看匹配优先级。

还有一层隐性成本：反代之后 `SERVER_URL` 应该改成相对路径才真正同源，但开发环境（Vite 5173 直连 3000）又需要绝对地址，等于给"环境"再分一次叉。

**结论：不反代。** 用"两个端口挂同一张证书"解决混合内容，风险为零，`SERVER_URL` 与开发环境都不用动。如果将来要加访问鉴权或想只暴露一个端口，再回来看这一步——那时反代才有正当收益。

## 六、主机名与 DNS：都不需要

- **PC 的 hosts 文件**：写 `C:\Windows\System32\drivers\etc\hosts` 需要管理员权限。服务以普通用户运行，为了一个名字去弹 UAC 不划算，而且 PC 侧用 `localhost` 已经在证书 SAN 里。
- **Android 解析 `.local`**：系统解析器**不实现 mDNS**，`anime.local` 这类名字在 Chrome / WebView 里解析不了（NDK 的 `NsdManager` 是给应用做服务发现用的，不进入系统 DNS 解析链路）。
- **路由器加静态 DNS**：可行，但要用户进后台配置，且换路由器、换房间、换网络（比如把 PC 搬到公司）就全部失效——壳里得随时回落手输地址。

**所以直接用 IP，不做任何 DNS 配置**：发现广播本来就会带回 IP，IP 变了执行一次 `cert renew`，客户端只认 CA。真要一个稳定的名字，最低成本方案是"路由器 DHCP 保留固定 IP"，而不是 DNS 记录。

### 如果将来一定要域名

补齐成本不大，但要一起做三件事，缺一个就会出现"能打开页面、接口全挂"：

1. 路由器加静态 DNS 或 DHCP 保留，**服务端与网页同时可解析**（同一个名字，不同端口）；
2. 证书**一张就够**：证书里不包含端口，也不区分服务，SAN 里写 `anime.home` + 各 IP + `localhost` 即可同时覆盖 47823 与 47824；
3. `@Cors()` 从 `*` 收紧到具体 origin。

### CORS 收紧：已完成（`7aaa904`）

原来的 `@Cors()` 是 `origin: *`，读写两面风险不同：

- **写请求**：已被 CSRF 的来源校验拦住（要求「页面主机 == 请求 Host 主机」）；
- **读请求**：`*` 意味着任意来源都能**读取** GET 响应。现代 Chrome 的 Private Network Access 会拦"公网页面 → 内网地址"，但 Firefox / Safari 与旧版本不能依赖。

规则：**仅当 `Origin` 的主机等于请求 `Host` 的主机时才回 `Access-Control-Allow-Origin`**，判定直接复用 CSRF 的 `isAllowedSource()`，两层同一个答案。

落地方式：新增 `server/middlewares/cors.ts`（在 `csrf()` 之前），移除 9 个 controller 上的 `@Cors()`；预检带 `Origin` 时直接 204 并回显请求头，`Vary: Origin` 补上，避免 `/video`、`/image` 的长缓存把来源头串给别的站点。7 条中间件用例覆盖同主机、跨站、预检、无 `Origin` 四种情况。

副作用是正向的：将来加域名时这条规则自动覆盖，不需要再改一次。

## 七、首次启动：发现 → 校验 → 配对

**1. 发现（UDP 广播）**：壳向 `255.255.255.255:47825` 发一段固定字符串 `ANIME_VIDEO_DISCOVER/1`（部分 ROM 收不到全局广播，需同时向子网广播地址补发一次）。服务端**单播**回一行 JSON：

```json
{
	"service": "anime-video",
	"name": "anime-video",
	"version": "1.0.0",
	"webPort": 47823,
	"apiPort": 47824,
	"https": true,
	"fingerprint": "AB:CD:…（服务器证书 SHA-256）",
	"pairRequired": true
}
```

应答里**没有地址字段**：客户端应当使用 UDP 包的来源地址，那才是「此刻从哪个地址连得上」的可靠答案。内容不含任何凭据；同一来源 1 秒内只应答一次，避免成为同网段的反射放大器。广播可能被路由器 AP 隔离挡住，必须保留手输 IP 兜底，并按失败类型给文案（超时 / 证书不符 / 配对码错 / token 失效）。

**2. 加密与身份校验**：建立 TLS 后比对服务端证书指纹与广播里的 `fingerprint`，不一致直接拒绝（防止同网段伪造广播）。指纹是 SHA-256（冒号分隔大写），与 Windows 证书存储用的 SHA-1 指纹不是同一个值。

**3. 配对**：电脑上执行 `pnpm server cli pair code`（或 GUI 面板调用同一命令）得到 6 位一次性码，5 分钟有效、用一次即失效；手机 `POST https://<IP>:47824/pair` 提交 `{ "code": "123456" }`，成功后：

- 响应体给出长期 token（存 Android Keystore 加密的 SharedPreferences），后续原生请求带 `x-app-token`；
- 同时种一个 `HttpOnly; SameSite=Strict` 的同站 cookie，WebView 里的页面与 hls.js 分片请求自动带上——**页面代码不需要知道 token**。

`pair` 路径不校验 token 与 CSRF（客户端这时还没有页面），安全性由配对码 + 按来源地址的失败限流（10 次 / 10 分钟）保证。服务所在电脑上的访问（回环地址）始终放行，PC 浏览器不需要配对。

⚠️ 页面与接口不同端口，跨源请求要带 cookie 必须是 credentials 模式：前端 axios 已设 `withCredentials`，hls.js 通过 `xhrSetup` 打开，CORS 回 `Access-Control-Allow-Credentials: true`。壳里如果自己发请求，不要漏掉这一项。

兜底：如果用户拒绝安装 CA，WebView 会走 `SslErrorHandler`。可以按"仅当证书指纹等于配对时记录的值"放行，但这属于自签场景的例外，必须同时满足「内网 IP + 指纹匹配」，不能做成"忽略所有证书错误"。

## 八、本地存储：SQLite，各端各存

- 已有接缝：`@/storage` 的 `StorageEngine` 抽象 + `setStorageDatabase()` 注入 + `schema-parser` 生成 DDL。壳只实现 `open / query / exec` 三个方法。
- 注入时机：Kotlin 在 `index.html` 里插内联脚本，**在应用挂载前**调 `setStorageDatabase(new SqliteEngine(bridge))`，否则首次读写已经落到 IndexedDB 了。
- 表结构沿用现有四张表，DDL 用解析器产物，不在 Kotlin 里手写。
- 不跨设备同步：手机记手机的，PC 记 PC 的。

## 九、原生截图桥

- 页面侧不变：canvas → Blob → `playerPlatform.clipboard.writeImage()`。
- 壳侧暴露 `window.__APP_NATIVE__.saveImage(base64)`，用 `ClipboardManager` 写 `image/png`，并顺带存一份到 `MediaStore` 相册。
- 前端接入点很小：`platform/clipboard.ts` 的 `writeImage()` 优先走桥，失败回退 `navigator.clipboard`。HTTPS 之后两条路都通，桥的价值是"更可靠 + 能进相册"。

## 十、下载页与安装方式

- `/download/`（页面）、`/download/app.apk`、`/download/app-version.json`（版本、大小、更新时间、更新说明）。
- 构建脚本把安装包拷进 `www/download/`，文件名带版本号；响应头 `application/vnd.android.package-archive` + `Content-Disposition: attachment`。
- **已定：交给系统**。壳里点下载直接 `ACTION_VIEW` 打开下载页，交给浏览器或系统下载器，用户在通知栏点开安装。
    - 好处：零安装权限（不需要 `REQUEST_INSTALL_PACKAGES`）、零 ROM 适配、不受"未知来源"策略影响。
    - 代价：多两步操作（下载 → 通知栏点开）；壳无法感知"用户是否真的装上了"。
    - 壳侧因此**不需要** `DownloadListener` 里的下载逻辑，只要保证页面里那个链接能被外部浏览器打开（`shouldOverrideUrlLoading` 里对 `/download/app.apk` 做 `ACTION_VIEW` 外跳）。
    - 将来若要升级成"壳内直装"，改动只在壳，服务端与页面都不用动。

## 十一、壳必须打开的开关

| 能力      | 设置                                                | 不做会怎样                   |
| --------- | --------------------------------------------------- | ---------------------------- |
| 内网证书  | `networkSecurityConfig` 信任打包的 CA               | 证书不受信，页面加载失败     |
| JS 与存储 | `javaScriptEnabled`、`domStorageEnabled`            | 白屏；部分 API 不可用        |
| 自动播放  | `mediaPlaybackRequiresUserGesture = false`          | 换集、连播的 `play()` 被拒绝 |
| 容器全屏  | `WebChromeClient.onShowCustomView/onHideCustomView` | 全屏按钮/双击/F 键静默失败   |
| 屏幕常亮  | `FLAG_KEEP_SCREEN_ON`（HTTPS 后 `wakeLock` 也可用） | 播放中熄屏                   |
| 返回键    | `OnBackPressedCallback`                             | 按返回直接退出 App           |
| 下载      | `setDownloadListener`                               | 页面上点 APK 没反应          |
| 横屏沉浸  | 全屏时隐藏 SystemUI 并允许横屏                      | 状态栏残留 / 画面被裁切      |
| 多播      | `CHANGE_WIFI_MULTICAST_STATE`（多播场景）           | 发现不到服务                 |

## 十二、安全边界

- 内网 HTTPS + 指纹校验 + 配对 token 之后，同网段陌生设备进不来；剩下的是"被信任的设备"这一层，可接受。
- 不要把端口映射到公网；下载页与配对页都不该出现在公网。
- 一次性配对码只在 PC 面板显示，不写配置、不广播。
- CA 私钥落在数据目录，权限 600；泄露等于内网 MITM 能力，删除后会重新生成（届时手机需要重新配对）。

## 十三、剩余待定

1. 配对码放在哪展示：桌面托盘面板（`desktop/` 已有面板）还是新的本地网页设置页——本轮不涉及桌面开发，先按"服务端出一个只读配对页 `/pair`"设计，配对码在控制台与页面上同时给出。
2. 发现失败时的兜底交互：手输 IP，还是扫码（PC 下载页显示二维码，内容就是 `https://<IP>:47823`）。
3. 证书生成实现：`@peculiar/x509` 纯 JS（推荐，跨平台、可控 SAN）还是 PowerShell `New-SelfSignedCertificate`（仅 Windows、免依赖，但要解析导出 PEM）。

## 十四、已定事项

| 决策         | 结论                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------- |
| 端口         | `47823/tcp`（web）、`47824/tcp`（API）、`47825/udp`（发现）；被占用时启动即失败，不静默换端口 |
| 端口反代     | **不做**。双端口同证书即可解决混合内容，不引入路由命名空间耦合                                |
| 主机名 / DNS | **不做**。直接用 IP，发现广播带回，IP 变了自动重签证书                                        |
| CORS         | **已完成**（`7aaa904`）：仅当 `Origin` 主机 == 请求 `Host` 主机时回 ACAO                      |
| 证书签发     | **自动**：CA 10 年、服务器证书 90 天按需重签，SAN 含 `localhost` 与所有网卡 IPv4              |
| 证书信任注册 | **手动**：`server cert install/remove/status` 三个子命令，GUI 面板调用；启动不再自动写存储    |
| 服务器证书   | 一张证书覆盖 47823 与 47824（证书不含端口）                                                   |
| 安装方式     | 交给系统下载器 / 浏览器，壳不承担安装                                                         |
| 本地存储     | SQLite 走 `setStorageDatabase()` 接缝，各端各存、不跨设备                                     |
| 截图         | 原生 `ClipboardManager` 桥 + `navigator.clipboard` 回退                                       |
| 桌面应用     | 本轮不涉及                                                                                    |

## 十五、开工顺序与前置

**可以开工，但必须按依赖顺序**，否则壳会没有东西可连：

| 阶段 | 内容                                                                                 | 产物                                                                                              | 为什么在前面                  |
| ---- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------- |
| S1   | 配置与端口：新增 `https` 段、端口改 47823/47824、端口占用即失败                      | `config.yaml`、`server/cli/*`                                                                     | 后面所有地址都由它决定        |
| S2   | 证书：签发 + `server cert status/install/remove`                                     | `server/src/cert/*`、CLI 子命令                                                                   | GUI 与浏览器都依赖它          |
| S3   | ✅ 已完成：发现（UDP 47825）、`/pair`、token 校验                                    | `server/src/{discovery,pairing}/*`、`middlewares/app-token.ts`、`controller/PairingController.ts` | 壳的启动流程依赖它            |
| S4   | ✅ 已完成：下载页 `/download/`、`app.apk`、`version.json`（含 SHA-256）              | `server/src/download/*`、`server/cli/web.ts`                                                      | 手机要靠它拿到安装包          |
| S5   | 代码完成，**待编译验证**：WebView + 发现/配对 + 桥（SQLite、截图）+ 全屏/常亮/返回键 | `android/`（Gradle 工程 + 10 个 Kotlin 文件）、`web/src/native/bridge.ts`                         | 只有 S1–S4 就绪才有得连       |
| S6   | 部分完成：网页设置页「客户端」已提供配对码与下载入口；托盘面板待编译环境             | `web/src/components/setting/ClientSettingsCard.vue`、`desktop/src/{cli,panel}.rs`                 | 依赖 S2 的 CLI 与 S3 的配对码 |

S1–S4 是纯服务端，互不阻塞，可以并行；S5 与 S6 可以同时开工，但都依赖 S1–S3。S6 属于桌面端扩展，与安卓客户端没有耦合，可以随时插队。

## 十六、和更早方案相比删掉了什么

删掉：本地 Node、Kotlin 本地 HTTP 服务、端口反代、Media3/ExoPlayer、设备端转封装、`assets/www` 内置、SAF 目录授权、`.local` 主机名与 DNS 配置、壳内直装、启动时自动写证书存储。

保留：极薄 WebView 壳 + 双端口同证书 HTTPS + UDP 发现与配对 + 本地 SQLite + 剪贴板桥 + 手动证书管理。播放、字幕、预览图、手势、快捷键全部沿用现有实现。
