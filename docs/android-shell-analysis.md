# 安卓外壳方案分析

> 结论型分析。目标：安装包尽可能小、程序内置、复用现有播放器。文中的体积数字凡是「估算」的都标注了，落地前必须实测。

## 一、结论摘要

| 问题                | 结论                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 用什么框架          | **原生 Kotlin + 系统 WebView**。不用 Tauri，不用 Capacitor，不用 Flutter。                                                                                         |
| 服务端怎么内置      | **不要把 Node 塞进 APK**。用 Kotlin 实现一个极小的本地 HTTP 服务（静态站 + JSON 数据 + 图片），播放走文件路径不过 HTTP。                                           |
| 安装包多大          | **3.5–5.5 MB**（不含媒体）；若启用 Media3 原生播放 **4.5–7 MB**。前端产物实测 1.7 MB。                                                                             |
| 播放器能直接用吗    | **有条件**：片源是 H.264/AAC 的 MP4/TS 时可以直接用，零改动；MKV / HEVC / 多音轨 / ASS 则不能。                                                                    |
| 播放核心要改吗      | **要**。但改动集中在已经留好的 `player/transport` 与 `player/platform` 两个接缝上，不推翻现有状态机与 UI。                                                         |
| 现有 HLS 能直接播吗 | **不建议**。HLS 分片由 Windows 版 FFmpeg 原生扩展在请求时生成，安卓上要么重编这个扩展并拖着 Node 运行（+50 MB 起），要么预生成（存储翻倍）。两者都与「包小」冲突。 |

## 二、现状盘点：为什么不能照搬

### 2.1 运行时拓扑

```text
浏览器 ──HTTP──> Koa(server, :3000) ──> .video.json / 目录扫描 / 图片
                          │
                          └──> hls.node（C++ + FFmpeg，Windows DLL）
                                master.m3u8 / media.m3u8 / 分片 .ts / 字幕 .vtt / 预览图 I-frame 轨

浏览器 ──HTTP──> web 服务(:3001) ──> www 静态产物（注入 __APP_CONFIG__ 与 CSRF meta）
```

三个关键事实：

1. **播放资源不是原始文件**。前端只认识 `master.m3u8`（`getMasterM3u8Url()`），分片由 FFmpeg 在请求时按需 remux：主视频流直接 copy（不重编码），非白名单音频实时转 AAC，预览图另出一条 I-frame 轨。这套能力集中在 `hls.node` 里，产物是 **Windows x64 的 `.node` + 一组 FFmpeg DLL**。
2. **桌面端不能复用**。`desktop/` 是 GPUI 写的 Windows 托盘控制器（`tray.rs` / `panel.rs`），负责调 server CLI、展示服务状态、打开浏览器，本身不含 WebView。所以安卓壳等于从零开始，不存在"顺手把桌面壳改成移动端"的路径。
3. **前端已经很小**。`web/dist` 实测 **1.7 MB / 56 个文件**，主 chunk 856 KB（gzip 267 KB，含 hls.js 与 Element Plus）。这意味着「包大」的压力几乎全部来自运行时与媒体库，而不是页面本身。

### 2.2 体积账

单 ABI（arm64-v8a）、release、R8 开启的估算：

| 组成                                             | 估算                                           | 说明                                                  |
| ------------------------------------------------ | ---------------------------------------------- | ----------------------------------------------------- |
| Kotlin 壳（Activity / WebView / 本地服务 / SAF） | 1.5–2.5 MB                                     | 不用 Compose，壳只有一个 Activity                     |
| 前端产物                                         | 1.7 MB                                         | 实测                                                  |
| AndroidX 基础库                                  | 0.5–1.0 MB                                     | R8 后                                                 |
| Media3（可选）                                   | +1.0–2.0 MB                                    | 官方文档称 1–3 MB，裁剪 extractor/renderer 后约省 40% |
| **合计**                                         | **3.5–5.5 MB**                                 | 不含媒体文件                                          |
| ~~内置 Node（nodejs-mobile）~~                   | ~~+54–113 MB~~                                 | 单 ABI 的 `libnode.so` 就这个量级，直接否决           |
| ~~Tauri v2~~                                     | 社区实测通用 APK 约 37 MB，按 ABI 拆分后个位数 | 且安卓端仍要写 JNI 调 Media3，无收益                  |

**媒体文件绝不能进 APK**：一部 24 分钟 1080p 番剧 300–800 MB，包体立刻以 GB 计，而且安装后还要解压一份。可行做法只有两种——首次启动从 assets 解压到私有目录（安装包 = 媒体体积，占用翻倍），或用户通过 SAF 授权一个目录（推荐，安装包与媒体彻底分离）。

## 三、三个关键判断

### 3.1 框架：原生 Kotlin + 系统 WebView

| 方案                       | 体积        | 适配度                                                         | 结论     |
| -------------------------- | ----------- | -------------------------------------------------------------- | -------- |
| **Kotlin + WebView**       | 最小        | 本地服务、SAF、前台服务、媒体通知、画中画、返回键全部原生直达  | **推荐** |
| Tauri v2（Rust + WebView） | +3–8 MB/ABI | 安卓侧要写 Rust 再 JNI 调 Media3；没有可复用的桌面壳           | 不选     |
| Capacitor                  | +2–3 MB     | 定位是"在线 App 的 WebView 容器"，本地文件与本地服务仍要自己写 | 不选     |
| Flutter / RN               | +8 MB 起    | 自带渲染引擎，与「复用 Vue 页面」矛盾                          | 不选     |

判断依据很简单：这个 App 的体积下限由**壳必须提供的原生能力**决定，而不是 UI 框架。我们要的能力（本地 HTTP、SAF 目录、MediaSession、前台服务、返回键、沉浸全屏）在 Kotlin 里都是一等公民；换任何跨端框架都得再包一层。

### 3.2 服务端：不要内置 Node

`nodejs-mobile` 的 `libnode.so` 在 arm64 上剥离符号后仍是 **54–113 MB**（不同构建配置），再加 FFmpeg 的 `.so`，包体直接失控。即便能接受体积，还要处理 `useLegacyPackaging`、`libc++_shared`、无 ICU 时区、原生扩展重编（`hls.node` 目前只编过 Windows）等一串坑。

推荐替代：

- **本地 HTTP 服务（Kotlin，`ServerSocket` 手写即可，约 200 行 / <50 KB）**，监听 `127.0.0.1` 的临时端口，职责只有三件：
    1. 发 `assets/www` 的静态文件，并对未知路径回退 `index.html`（前端用的是 `createWebHistory`，必须有 history fallback）；
    2. 发 `index.html` 时注入 `window.__APP_CONFIG__` 与 CSRF meta（照抄 `server/cli/web.ts` 的注入逻辑，`__APP_CONFIG__` 是裸标识符，运行时解析到全局）；
    3. 提供 series / season / episode / settings / image 的 JSON 接口与图片字节。
- **`127.0.0.1` 属于「潜在可信来源」**，`navigator.clipboard`、`navigator.wakeLock`、全屏这些能力都可用——本批次刚做的平台层可以直接生效，不需要再补 HTTPS 或混合内容放行。
- 端口用 `bind(:0)` 拿系统分配的端口，避免固定端口被占用；拿到实际端口后再 `loadUrl("http://127.0.0.1:<port>/")`。

另一条路是把静态站交给 `WebViewAssetLoader`（`https://appassets.androidplatform.net`）、接口改走 `@JavascriptInterface` 桥。它更"原生"、无端口、启动更快，但要在 `web/src/api.ts` 增加一个本地适配器，前端改动明显大于方案 A。**建议先 A 起步，B 作为演进**——两者体积几乎一样，差别在改造面。

要移植的接口面（按现有 controller）：

| 必须                                     | 可延后 / 可裁剪                                               |
| ---------------------------------------- | ------------------------------------------------------------- |
| Series / Season / Episode 增删改查、排序 | Bangumi 同步（需网络与密钥）                                  |
| Directory 扫描（改为 SAF 树遍历）        | AI 标签/简介（需网络与密钥）                                  |
| Image 读取                               | System 信息（CPU/内存，可留空→标题栏自动走非 `.system` 布局） |
| Settings                                 | HLS 分片、预览图轨、字幕轨（原生播放后全部不需要）            |

### 3.3 播放核心：分两条路，按片源格式选

**A. 直接复用 `<video>` + hls.js（零改动）**

成立条件：片源是 **H.264 + AAC 的 MP4/TS**，且能通过本地 HTTP 以 Range 提供（或直接给 `file://`）。此时 `MediaTransport` 的 html5 实现原样可用，`VideoPlayer.vue` 一行不改。

注意两个惩罚项：

- hls.js 需要先有 m3u8 与分片。**没有 FFmpeg 就没有分片**，所以这条路实际上等于「只播 MP4，且去掉 HLS 包装」——需要给 `videoPath` 增加"直连文件"分支，绕过 `getMasterM3u8Url()`。
- MSE 对 HEVC 的支持在安卓上是**看设备和 ROM** 的：`MediaSource.isTypeSupported()` 返回 false，或者返回 true 但只有声音没画面（厂商 WebView 裁剪/解码异常都有实例）。低端机与老 ROM 基本不可用。

**B. 原生 Media3 / ExoPlayer（推荐）**

Media3 直接读容器，不需要任何转封装：

| 能力                              | Media3                                      | 说明                                                  |
| --------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| MP4 / MKV / WebM / TS / FLV / MOV | 原生 extractor 支持                         | 覆盖现有 `allowedVideoExtensions` 的绝大多数          |
| AVI / WMV                         | 不支持                                      | 需要 FFmpeg 扩展（+10–20 MB），或导入时在桌面端先转   |
| H.264 / HEVC 硬解                 | 走 `MediaCodec`                             | 与 WebView 同一套硬件解码；10-bit HEVC 部分机型无硬解 |
| AAC / FLAC / MP3 / AC3 / EAC3     | 支持                                        | FLAC 有软解                                           |
| DTS / TrueHD                      | 多数机型只能直通或失败                      | 动漫 BDRip 常见，需要注意                             |
| ASS / SSA 字幕                    | 内置 `SubtitleDecoderFactory`，样式支持有限 | 复杂特效、字体、定位比不上 libass                     |
| 内嵌多音轨 / 多字幕               | 原生枚举                                    | 比现在"服务端切字幕轨"更直接                          |

**HLS 要不要保留？** 建议安卓端完全不要：

- HLS 的价值是"把 MKV/AVI 变成浏览器能播的 TS"，而 Media3 本来就能直读 MKV；
- 保留 HLS 就要在设备上产生分片 = 移植 `hls.node`（NDK 编 FFmpeg，几十 MB `.so`）或预生成（存储翻倍）；
- HLS 的另一个用途是预览图 I-frame 轨，Media3 侧改用 `MediaMetadataRetriever`（或预生成雪碧图）即可。

代价是**预览图与截图要重做**：`useHlsImagePreview` 依赖 `hls.createImageIFramePlayer()`，原生播放后这条链路整体失效。这是本次切换里工作量最不显眼、但必须提前排期的一块。

## 四、推荐架构

```text
┌─────────────────────────── Android App ───────────────────────────┐
│ MainActivity                                                      │
│  ├── WebView（透明背景，承载全部 UI = 现有 Vue 页面）              │
│  ├── LocalServer（127.0.0.1:随机端口）                             │
│  │     ├── GET /                → assets/www（含 history fallback）│
│  │     ├── GET /index.html      → 注入 __APP_CONFIG__ + CSRF meta  │
│  │     └── GET /data|/image/*   → .video.json / 图片字节           │
│  ├── PlayerBridge（@JavascriptInterface）                          │
│  │     └── Media3 Player + SurfaceView（WebView 下层）             │
│  ├── LibraryRepository（SAF 树 URI → 扫描 → .video.json）          │
│  └── StorageBridge（可选，IndexedDB → SQLite）                     │
└───────────────────────────────────────────────────────────────────┘
```

分层原则与 Web 侧保持一致：**Web 层不认识 Android**，所有原生能力都从已有的两个接缝进入——

| 接缝                                               | 现在                           | 安卓上的实现                                                                          |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------- |
| `player/transport/html5.ts`                        | hls.js + `<video>`             | 新增 `transport/native.ts`，同一接口调桥                                              |
| `player/platform/{fullscreen,clipboard,lifecycle}` | 浏览器 API                     | 新增 `platform/native`，改为调桥（沉浸全屏 / ClipboardManager / FLAG_KEEP_SCREEN_ON） |
| `storage.setStorageDatabase()`                     | IndexedDB / localStorage       | 注入 `NativeSqliteEngine`（`schema-parser` 已能生成 SQLite DDL）                      |
| `player/commands.ts` 返回键                        | 尚未实现（上一批次已说明原因） | 壳层拦截 `OnBackPressedCallback` → 桥回调 → `close()`                                 |

第三行和第四行是这次重构提前埋好的，安卓接入时基本是"填空"而不是"改架构"。

### 4.1 播放要补的抽象

当前 `MediaTransport` 只管"源"（`invalidate` / `load` / `clear` / 字幕 / 截图 / `getHls`），`play/pause/seek/rate/volume` 仍由 `VideoPlayer.vue` 直接操作 `<video>`，媒体事件也绑在组件上。接原生播放器前必须补两件事：

1. **把播放控制收进 transport**：`play()` / `pause()` / `seek()` / `setRate()` / `setVolume()`。
2. **把媒体事件改成回调**：`onTimeUpdate` / `onDurationChange` / `onBuffer` / `onEnded` / `onError` / `onCanPlay`，由 transport 内部决定是 `<video>` 事件还是桥回调。

这两步在纯 Web 上收益为零（当时判断"收益为负"是对的），但接原生播放器时是硬前置。建议现在不动，等确认要上 Media3 时作为独立一次重构做，并有现成测试兜底。

### 4.2 桥接口草案

| 方法                                                                  | 说明                                                                      |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `load(uri, { startTime, rate, volume })`                              | `uri` 为 `content://` 或 `file://`                                        |
| `play()` / `pause()` / `seekTo(ms)` / `setRate(x)` / `setVolume(0-1)` | 播放控制                                                                  |
| `selectTrack(type, id)`                                               | 音轨 / 字幕轨（原生枚举后推给前端）                                       |
| `captureFrame(ms)` → base64                                           | 截图（`PixelCopy` 或 `MediaMetadataRetriever`）                           |
| `thumbnail(ms)` → base64                                              | 时间轴预览图，带内存 LRU                                                  |
| 事件 → `evaluateJavascript`                                           | `onState` / `onTime` / `onDuration` / `onBuffer` / `onTracks` / `onError` |

约定：事件用单条 JSON 字符串推送，前端在 transport 里解析；不要每条事件一次 `callHandler`（低端机会积压）。

## 五、分阶段落地

| 阶段 | 内容                                                                    | 验收                             |
| ---- | ----------------------------------------------------------------------- | -------------------------------- |
| P0   | 壳 + LocalServer + assets/www，能打开首页、浏览列表                     | 冷启动 < 1.5 s，包体 < 4 MB      |
| P1   | 数据层：SAF 授权目录 → 扫描 → `.video.json`；series/season/episode 接口 | 与桌面端数据文件互通             |
| P2   | 播放 A 路：H.264 MP4 直连，复用现有 `<video>`                           | 播放、进度、音量、倍速、字幕可用 |
| P3   | 播放 B 路：Media3 + `transport/native.ts`，补 4.1 的两项抽象            | MKV/HEVC 可播，预览图与截图可用  |
| P4   | 壳能力：返回键、画中画、媒体通知、常亮、沉浸全屏                        | 与 Web 端快捷键语义一致          |
| P5   | 收尾：ABI split、R8、WebView 版本门槛、存储迁 SQLite                    | 单 ABI 包体达标                  |

## 六、风险清单

| 风险                                           | 影响                 | 应对                                                                                                      |
| ---------------------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------- |
| 国产 ROM 的 WebView 内核版本参差（X5/UC 内核） | 白屏、MSE 缺失       | 启动时读 `WebView.getCurrentWebViewPackage()`，低于 Chromium 100 给出提示；最低支持版本写进 manifest 检查 |
| HEVC 10-bit / DTS 音轨                         | 有画面无声，或黑屏   | 导入时探测编码，无硬解/无解码器的片源标记为"需转码"，引导桌面端先转                                       |
| 预览图链路失效                                 | 时间轴 hover 变空白  | P3 阶段用 `thumbnail(ms)` 顶替，保留降级为纯时间显示                                                      |
| 媒体体积被误认为"内置"                         | 包体失控             | 明确：程序内置，媒体走 SAF 或首启解压                                                                     |
| `__APP_CONFIG__` 裸标识符依赖运行时注入        | 页面拿不到配置直接崩 | Kotlin 侧必须注入；补一条"缺配置时页面显示可读错误"的前端兜底                                             |
| IndexedDB 被系统清理                           | 进度丢失             | 迁 SQLite（`setStorageDatabase()` 已留口），或在 `flushStorage()` 之后再加一层文件备份                    |

## 七、需要拍板的三个选择

1. **片源格式**：库里是否允许 MKV/HEVC/DTS？允许 → 必须走 Media3（+1–2 MB、多一轮 transport 重构）；全部能保证 H.264/AAC MP4 → 可以走 A 路，包最小、改动最少。
2. **媒体交付方式**：SAF 授权目录（推荐）还是首启从 assets 解压（安装包含媒体）？
3. **是否保留 Bangumi 同步与 AI**：保留则壳里要带网络与密钥管理，且不再是纯离线 App。
