# 安卓客户端方案分析（WebView 直连内网服务）

> 本文替换先前的「服务端内置」方案。真实形态是：**服务全部跑在 PC 上，手机只装一个极薄的 WebView 壳，直连 PC 的内网地址**，APK 本身也由 PC 的服务分发。因此不涉及本地服务、不涉及转封装、不涉及离线资源。

## 一、拓扑

```text
PC（服务端）
├── server  0.0.0.0:3000   Koa API + hls.node（FFmpeg 按请求生成 m3u8 与分片）
├── web     0.0.0.0:3001   www 静态站，注入 __APP_CONFIG__ 与 CSRF meta
└── download/app.apk        打包产物，供手机下载

手机（壳）
└── WebView ──http──> http://<PC内网IP>:3001   （页面内再直连 :3000 取接口/分片）
```

壳的职责只有：打开地址、允许明文与自动播放、承接全屏、保持常亮、处理返回键、下载 APK。**没有本地服务、没有 assets 站点、没有媒体库。**

## 二、体积

| 组成                                             | 估算            |
| ------------------------------------------------ | --------------- |
| Kotlin 壳（单 Activity + WebView + 设置/错误页） | 0.8–1.5 MB      |
| 无前端产物、无 Media3、无 Node、无 FFmpeg        | 0               |
| **合计**                                         | **约 1–1.5 MB** |

这已经是这个形态的下限：体积只剩 Activity、WebView 胶水、图标与启动页。装完占用也接近最小值。

## 三、播放能直接复用吗

**能，一行播放代码都不用改。**

- hls.js 在 Android WebView（Chromium 内核）里可用，MSE 支持 H.264/AAC 的 TS 分片；
- m3u8 内部是相对 URI（`media.m3u8`、`<id>.ts`、`<stream>/subtitle.m3u8`），跟着播放列表的地址走，换成内网 IP 不需要改任何生成逻辑；
- 服务端 remux 主视频流是 **copy**，不重编码，所以码率、分辨率、B 帧时间戳都与桌面一致。

**唯一真实的播放风险是 HEVC。** remux 不转码，HEVC 片源进 TS 后仍是 HEVC，而 Android WebView 的 MSE 对 HEVC 的支持完全取决于机型的 `MediaCodec` 与 ROM 定制：轻则 `isTypeSupported` 为 false，重则能建源但只有声音没画面。H.264/AAC 的片源没有这个问题。判断方法很简单——先在手机浏览器里直接打开这个地址播一集，能播则壳也不用做任何额外处理；不能播则只有两条路：服务端为该片源提供 H.264 版本，或改用原生播放（这就回到了本地播放器方案，与"薄壳"目标冲突）。

## 四、壳必须打开的开关（不打开就是白屏/不能播）

| 能力        | Android 设置                                                                     | 不做会怎样                                                                |
| ----------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 明文 HTTP   | `android:usesCleartextTraffic="true"`（或 network-security-config 放行内网网段） | API 28+ 默认禁止，页面直接加载失败                                        |
| JS 与存储   | `javaScriptEnabled`、`domStorageEnabled`                                         | 白屏；IndexedDB 不可用，进度存不下                                        |
| 自动播放    | `mediaPlaybackRequiresUserGesture = false`                                       | 换集、连播的 `video.play()` 被拒绝                                        |
| 容器全屏    | `WebChromeClient.onShowCustomView/onHideCustomView`                              | 全屏按钮/双击/F 键静默失败（WebView 不走 `requestFullscreen` 的默认路径） |
| 屏幕常亮    | `FLAG_KEEP_SCREEN_ON`（播放中）                                                  | 见第五节：`navigator.wakeLock` 在 http 下不可用                           |
| 返回键      | `OnBackPressedCallback`                                                          | 按返回直接退出 App，而不是关播放器/回上一页                               |
| 下载        | `setDownloadListener` + `DownloadManager`                                        | 页面上点 APK 链接没反应                                                   |
| 状态栏/横屏 | 全屏时隐藏 SystemUI 并允许横屏                                                   | 全屏后仍有状态栏，或画面被竖屏裁切                                        |

## 五、现有架构对这个模型的偏离

按「是否阻断」排序，标了状态：

| #   | 问题                                                              | 影响                                                                                                               | 状态                                                            |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| 1   | `SERVER_URL` 固定用 `config.yaml` 的 `server.host`（`localhost`） | 手机打开了页面，接口与 m3u8 全指向手机自己，**整个 App 不可用**                                                    | **已修**：配置为回环地址时改用 `location.hostname`（`ae765d3`） |
| 2   | API 监听 `0.0.0.0`、web 服务默认全接口                            | 内网可达                                                                                                           | 已满足，无需改                                                  |
| 3   | CORS：路由级 `@Cors()` 为 `origin: *` 且回显请求头                | 3001 页面调 3000 接口的预检可通过（含 `x-csrf-token`）                                                             | 已满足                                                          |
| 4   | CSRF 来源校验 = 「页面主机 == 请求 Host 主机」+ 端口白名单        | 主机名统一后写操作可通过                                                                                           | 已满足（依赖第 1 条）                                           |
| 5   | 截图写入剪贴板、屏幕常亮依赖 **secure context**                   | http 内网地址不算安全上下文：`navigator.clipboard` 不存在（截图必失败）、`navigator.wakeLock` 无效（播放中会熄灭） | **未解决**：需壳补桥，或前端接受降级                            |
| 6   | 观看进度存在浏览器 IndexedDB                                      | 手机与 PC 的进度互不相通，两边各记一份                                                                             | **未解决**：取决于你要不要跨设备续播                            |
| 7   | 没有 APK 分发路由                                                 | 手机没法下载                                                                                                       | 未做                                                            |
| 8   | 全屏走 `element.requestFullscreen()`                              | WebView 需 `onShowCustomView`，见第四节                                                                            | 壳侧处理                                                        |

第 5 条值得展开，因为它直接打在刚做完的平台层上：`playerPlatform.clipboard.writeImage()` 在 http 下会抛「当前环境不支持写入图片到剪贴板」，`lifecycle.keepAwake()` 会静默无效——两处都是按"能力缺失就降级"写的，所以不会崩，但**功能事实上不在了**。手机端要保住截图，只能用 `@JavascriptInterface` 暴露 `ClipboardManager`，或把截图改成"下载图片到相册"。

## 六、APK 分发

- 服务端加一条静态路由（复用 web 服务的静态目录最简单），返回 `Content-Type: application/vnd.android.package-archive` + `Content-Disposition: attachment`；
- 文件放打包产物目录，由构建脚本拷进 `www/download/`，与前端产物一起发布；
- 版本对不上时页面提示更新：把 `versionName` 写进文件名或一个 `app-version.json`，页面读它并与壳上报的版本比较（壳可通过 UA 后缀或桥上报版本）；
- 首次安装需要在系统里允许"安装未知应用"，这是 Android 的硬限制，无法绕过。

## 七、安全

- 内网 HTTP 明文、**无鉴权**：同一网段（包括访客 WiFi）的任何设备都能读片库、改数据。CSRF 只防"别的网站跨站调用"，不防"同网段直接连"。
- 若要收敛，成本从低到高：监听指定网卡 → 加一个访问口令（自定义头或简单 Bearer，前端注入）→ HTTPS 自签证书（移动端还要处理信任，不划算）。
- 家庭自用可以先不加，但别把端口映射到公网。

## 八、待你确认

1. **壳首次启动怎么拿地址**：手动输入 + 记住（最简单），还是做局域网广播自动发现？
2. **截图在手机上失效**是否接受？如不接受，我加一个最小剪贴板桥。
3. **观看进度要不要跨设备**？要的话服务端得存一份，前端从 `VideoInfoStorage` 切到接口。
4. **下载入口放哪**：设置页一个"下载客户端"，还是首页角落常驻？

## 九、和上一版方案相比删掉了什么

删掉：本地 Node、Kotlin 本地 HTTP 服务、Media3/ExoPlayer、设备端转封装、`assets/www` 内置、SAF 目录授权、SQLite 迁移。

保留：一个极薄的 WebView 壳，以及第四节那 8 个开关。播放、字幕、预览图、快捷键全部沿用现有实现。
