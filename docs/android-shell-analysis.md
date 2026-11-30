# 安卓客户端方案分析（WebView 直连内网服务）

> 形态：**服务全部跑在 PC 上，手机只装一个极薄的 WebView 壳，通过内网 HTTPS 直连**，APK 由 PC 的服务分发。不涉及本地服务、不涉及转封装、不涉及离线资源。
>
> 已确认的四个决策：内网专用证书走 HTTPS、观看进度各端本地各自存、首次启动局域网广播发现并加密配对、截图走原生桥。APK 下载放服务端固定路径并提供下载页。

## 一、拓扑

```text
PC（服务端）
├── web     0.0.0.0:3443   静态站 + 反代 /data /image /video（HTTPS，内网专用证书）
├── server  0.0.0.0:3000   Koa API + hls.node（FFmpeg 按请求生成 m3u8 与分片）
├── udp     0.0.0.0:47823  发现广播：只回应用名、地址、端口、证书指纹
└── www/download/          app.apk + app-version.json + 下载页

手机（壳）
├── 发现 → TLS 校验 → 配对 → 打开 https://<PC>:3443
└── WebView + 原生桥（剪贴板截图、SQLite、版本上报）
```

**建议把两个端口合成一个**：让 web 服务反代 `/data`、`/image`、`/video` 到 3000。这样只签一张证书、只开一个端口、不用再依赖 CORS，也不会出现「https 页面请求 http 分片」的混合内容拦截。工作量就是 Koa 侧加一个 `http-proxy` 中间件。

## 二、体积

| 组成                                                       | 估算          |
| ---------------------------------------------------------- | ------------- |
| Kotlin 壳（单 Activity + WebView + 发现/配对页 + 错误页）  | 1–1.8 MB      |
| SQLite 引擎（用系统 `android.database.sqlite`，不引 Room） | 0             |
| 无前端产物、无 Media3、无 Node、无 FFmpeg                  | 0             |
| **合计**                                                   | **约 1–2 MB** |

体积只剩 Activity、WebView 胶水、图标与启动页。引 Room 会多 1 MB 左右，没必要——桥只需要 `exec/query` 两个方法。

## 三、播放能否直接复用

**能，播放代码一行不用改。**

- hls.js 在 Android WebView（Chromium）里可用，MSE 支持 H.264/AAC 的 TS 分片；
- m3u8 内部是相对 URI（`media.m3u8`、`<id>.ts`、`<stream>/subtitle.m3u8`），跟着播放列表地址走，换主机不影响生成逻辑；
- 服务端 remux 主视频流是 **copy**，不重编码，码率/分辨率/时间戳与桌面一致；
- 走 HTTPS 之后页面进入安全上下文，`navigator.wakeLock` 恢复可用，屏幕常亮不必全靠原生。

**唯一真实的播放风险是 HEVC。** remux 不转码，HEVC 片源进 TS 仍是 HEVC，而 Android WebView 的 MSE 对 HEVC 支持取决于机型 `MediaCodec` 与 ROM 定制：轻则 `isTypeSupported` 为 false，重则只有声音没有画面。H.264/AAC 没有这个问题。验证方法：手机浏览器直接打开地址播一集，能播则壳不用做额外处理。

## 四、内网专用证书（HTTPS 可行性）

**可行，而且推荐做。** 关键点：

1. **自建 CA + 服务器证书**：`mkcert` 或一条 `openssl` 命令即可生成内网 CA 与服务器证书，`SAN` 写访问用的主机名或 IP。
2. **Android 7+ 不信任用户安装的 CA**：应用（含 WebView）默认只信系统 CA。正确做法不是让用户去装证书，而是**把自建 CA 打进 APK**，用 `res/xml/network_security_config.xml` 只信任它，并把作用域限定到该域名：

    ```xml
    <network-security-config>
      <domain-config>
        <domain includeSubdomains="false">anime.local</domain>
        <trust-anchors><certificates src="@raw/anime_ca" /></trust-anchors>
      </domain-config>
    </network-security-config>
    ```

    WebView 遵循应用的 network security config，所以这一份配置同时覆盖页面与分片请求。

3. **必须用主机名而不是裸 IP**：IP 变了证书 SAN 就对不上。用 `anime.local`（mDNS）或在路由器上做 DHCP 保留 + 静态 DNS。证书里额外加 IP 作为 SAN 只能兜底，不能替代主机名。
4. **两个服务都要 HTTPS**：页面是 https 而分片是 http 会被当混合内容拦掉——这也是上面建议「单端口反代」的原因。
5. **收益**：截图用的 `navigator.clipboard`、屏幕常亮用的 `navigator.wakeLock` 都要求安全上下文，HTTP 下直接不存在；上 HTTPS 后这两条能力在网页侧就能工作，原生桥只作为增强而非唯一手段。

代价：证书要随部署生成（安装包不必重签，CA 可固定），以及服务启动时要能读到证书与私钥路径（新增 `https` 配置段）。

## 五、首次启动：发现 → 校验 → 配对

「能连上就必须是加密的、而且确认是同一台 PC」，分成三步，全部发生在启动加载页里：

**1. 发现（UDP 广播）**

- 壳向 `255.255.255.255:47823` 发探测包；PC 的 web 服务监听该端口，回复：
  `{ name, host, httpsPort, fingerprint, version, pairRequired }`。
- 回复里**不放任何敏感信息**，只放"我是谁、在哪个地址、证书指纹是什么"。
- 广播可能被路由器的 AP 隔离挡住，所以必须保留「手动输入地址」兜底，并给出可读的失败原因。

**2. 加密与身份校验（TLS + 指纹）**

- 用发现到的地址建立 TLS，把服务端证书的 SHA-256 指纹与广播里的 `fingerprint` 比对——不一致直接拒绝（防止有人在同一网段伪造广播把流量引到自己机器）。
- 指纹固定（pinning）之后，即使攻击者拿到一张公信 CA 签发的证书也进不来。

**3. 配对（一次性码换长期令牌）**

- 首次连接进入配对页：PC 端面板显示 6 位一次性码（有效期 5 分钟），手机输入后 `POST /pair`。
- 服务端校验通过后签发长期 token，壳存进 **Android Keystore 加密的 SharedPreferences**；之后所有请求带 `X-App-Token`。
- token 与 CSRF 是两层不同的事：CSRF 防"别的网站跨站调用"，token 防"同网段的陌生设备"。两者都要留。

失败路径要明确：发现超时 / 证书指纹不符 / 配对码错误 / token 失效（回配对页），每一种都给独立文案，不要一律"连接失败"。

## 六、本地存储：SQLite，各端各存

- 已有接缝：`@/storage` 的 `StorageEngine` 抽象 + `setStorageDatabase()` 注入 + `schema-parser` 生成 DDL。壳只需要实现一个 `SqliteStorageEngine`，桥暴露 `open / query / exec`。
- 注入时机：Kotlin 在 `index.html` 里插一段内联脚本，在应用挂载前 `setStorageDatabase(new SqliteEngine(bridge))`；否则业务首次读写就已经落到 IndexedDB 上了。
- 不跨设备同步，符合"各端管各自的"：手机记自己看到的进度，PC 记自己的。代价是换设备要重新找位置，可以接受。
- 表结构沿用现有四张表（settings / series_state / season_state / episode_state），DDL 直接用解析器产物，不要在 Kotlin 里手写一份。

## 七、原生截图桥

- 页面侧现状：`takeVideoShotToClipboard()` 截的是 `<video>` 的 canvas，拿到 Blob 后交给 `playerPlatform.clipboard.writeImage()`。
- 壳侧：暴露 `window.__APP_NATIVE__.saveImage(base64)`，用 `ClipboardManager` 写入 `image/png`（顺带写一份 `MediaStore` 到相册更稳）。
- 前端接入点很小：`platform/clipboard.ts` 的 `writeImage()` 优先走原生桥，失败再回退 `navigator.clipboard`。HTTPS 之后两条路径都可用，桥的意义是"更可靠 + 能进相册"。
- 传输约定：base64 走一次字符串，1080p PNG 约 1–3 MB，走 `evaluateJavascript` 接收没问题；不要每帧都传。

## 八、APK 下载页

- 固定路径：`/download/`（下载页）+ `/download/app.apk`（安装包）+ `/download/app-version.json`（版本、大小、更新时间、更新说明）。
- 构建脚本把安装包拷进 `www/download/`，与前端产物一起发布；版本号写进文件名（`anime-video-1.2.0.apk`），页面读 `app-version.json` 渲染。
- 响应头：`Content-Type: application/vnd.android.package-archive` + `Content-Disposition: attachment`。
- 下载页内容：版本、大小、更新时间、更新说明、下载按钮；如果在壳内打开，可对比壳上报的版本提示"有新版本"。
- 壳内点击下载：`DownloadListener` 交给 `DownloadManager`，下载完成后用 `FileProvider` + `ACTION_VIEW` 触发安装（需要用户在系统里允许"安装未知应用"，这是硬限制）。

## 九、壳必须打开的开关

| 能力      | 设置                                                            | 不做会怎样                      |
| --------- | --------------------------------------------------------------- | ------------------------------- |
| 内网证书  | `networkSecurityConfig` 指向打包的自建 CA                       | 证书不受信，页面加载失败        |
| JS 与存储 | `javaScriptEnabled`、`domStorageEnabled`                        | 白屏；IndexedDB/部分 API 不可用 |
| 自动播放  | `mediaPlaybackRequiresUserGesture = false`                      | 换集、连播的 `play()` 被拒绝    |
| 容器全屏  | `WebChromeClient.onShowCustomView/onHideCustomView`             | 全屏按钮/双击/F 键静默失败      |
| 屏幕常亮  | `FLAG_KEEP_SCREEN_ON`（HTTPS 后 `wakeLock` 也可用，但原生更稳） | 播放中熄屏                      |
| 返回键    | `OnBackPressedCallback`                                         | 按返回直接退出 App              |
| 下载      | `setDownloadListener` + `DownloadManager`                       | 页面上点 APK 没反应             |
| 横屏沉浸  | 全屏时隐藏 SystemUI 并允许横屏                                  | 状态栏残留 / 画面被竖屏裁切     |
| 广播发现  | `CHANGE_WIFI_MULTICAST_STATE`（多播场景）                       | 发现不到服务，只能手输地址      |

## 十、安全边界

- 内网 HTTPS + 证书指纹 + 配对 token 之后，"同网段随便谁都能读片库"这个问题基本解决；剩下的是 PC 本机与局域网内被信任设备的边界，属于可接受范围。
- 不要把这套端口映射到公网；下载页与配对页都不该出现在公网。
- 一次性配对码在 PC 面板显示，不要写进配置文件、不要广播出去。

## 十一、剩余待定

1. 是否按建议做**单端口反代**（我倾向做：少一张证书、少一层 CORS、不留混合内容隐患）。
2. 主机名怎么定：`anime.local`（mDNS）还是路由器 DHCP 保留 + 静态 DNS。
3. 壳内下载完成后是直接触发安装，还是先跳到系统下载管理让用户点。

## 十二、和更早方案相比删掉了什么

删掉：本地 Node、Kotlin 本地 HTTP 服务（改为反代）、Media3/ExoPlayer、设备端转封装、`assets/www` 内置、SAF 目录授权。

保留：极薄 WebView 壳 + HTTPS 内网证书 + 发现配对 + 本地 SQLite + 剪贴板桥。播放、字幕、预览图、手势、快捷键全部沿用现有实现。
