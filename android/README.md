# 安卓壳（WebView 直连内网服务）

极薄的 WebView 容器：服务与片库全在电脑上，手机只是把它打开。没有本地服务、没有转封装、没有内置前
端产物，页面从电脑的 `https://<IP>:47823` 加载，接口与分片走同一台机器的 `47824`。

## 目录

```text
android/
├── settings.gradle.kts / build.gradle.kts      AGP 8.7.3 + Kotlin 2.0.21
├── gradle/wrapper/gradle-wrapper.properties    Gradle 8.9
└── app/src/main/
    ├── AndroidManifest.xml
    ├── java/com/animevideo/shell/
    │   ├── MainActivity.kt      WebView 容器：全屏、常亮、返回键、下载外跳、证书固定
    │   ├── ConnectActivity.kt   发现 → 确认指纹 → 输入配对码
    │   ├── Discovery.kt         UDP 47825 探测（全局广播 + 子网广播）
    │   ├── PairingClient.kt     HTTPS 配对，自建信任链（指纹固定）
    │   ├── CertTrust.kt         证书 SHA-256 指纹与 pinning TrustManager
    │   ├── NativeBridge.kt      window.__APP_NATIVE__：截图、常亮、SQLite
    │   ├── DatabaseBridge.kt    SQLiteOpenHelper，执行页面发来的 DDL 与语句
    │   ├── ServerConfig.kt      已连接服务端的持久化
    │   ├── TokenCipher.kt       配对 token 的 Keystore 加密
    │   └── Ui.kt                连接页的少量样式工具
    └── res/                     深色主题、自适应图标、网络安全配置
```

## 编译

1. **需要 JDK 17 或 21**（AGP 8.7 的要求）。Android Studio 自带 JBR 即可，无需单独安装。
2. 用 Android Studio **打开 `android/` 目录**，不要打开仓库根目录——根目录是 pnpm 工作区，没有 Gradle 配置。
3. 本仓库没有提交 `gradle-wrapper.jar`（二进制，且版本随 Gradle 变化）。首次打开时二选一：
    - 在 Android Studio 提示里选 “Use local Gradle distribution”，指向本机 Gradle 8.9+；
    - 或本机装好 Gradle 后执行 `cd android && gradle wrapper --gradle-version 8.9` 生成 wrapper。
4. `local.properties`（`sdk.dir`）由 Android Studio 自动生成，不入库。

`minSdk 26`（Android 8.0）/ `targetSdk 35`。只依赖 `androidx.core` 与 `androidx.activity`，release 开
启 R8 后包体约 1–1.5MB。

## 首次使用

电脑上：

```text
pnpm server cli cert create     # 只在第一次做，签发内网 CA 与服务器证书
pnpm server cli cert install    # 可选：让电脑浏览器也信任（手机不需要）
pnpm server start               # 47823 / 47824 / 47825
pnpm server cli pair code       # 显示 6 位配对码，5 分钟有效
```

手机上：

1. 打开 App →「搜索局域网服务」→ 点出现的设备；
2. 核对显示出来的证书指纹（电脑上 `pnpm server cli cert status` 里的 SHA-256）；
3. 输入配对码 → 进入页面。

已配对过会直接进播放器，连接页不再出现。

## 换电脑 / 换 IP / 重签证书

IP 变了要重新配对：App 连不上时会给出错误页，点「重新发现服务」回到连接页；也可以在系统设置里清除应用
数据。电脑侧换 CA 后必须重新配对——指纹变了，固定校验会直接拒绝，这是设计如此。

## 与网页端的契约

页面通过 `window.__APP_NATIVE__` 使用原生能力，普通浏览器里这个对象不存在，所有调用点都会退回浏览器
API（见 `web/src/native/bridge.ts`）。桥方法一律**同步返回 JSON 字符串**：

| 方法                | 入参                  | 返回                             |
| ------------------- | --------------------- | -------------------------------- |
| `platform()`        | —                     | `"android"`                      |
| `appVersion()`      | —                     | 版本号字符串                     |
| `saveImage(base64)` | 不含 `data:` 前缀     | `{ ok, gallery }`                |
| `keepScreenOn(on)`  | 布尔                  | `{ ok }`                         |
| `dbExec(payload)`   | `{ statements: [] }`  | `{ ok, statements }`             |
| `dbQuery(payload)`  | `{ sql, args }`       | `{ ok, rows }`                   |

数据库桥不实现表结构：页面启动时把 `schema-parser` 生成的 DDL 发过来，两端共用同一份来源。存储优先走
原生 SQLite，桥不可用或打开失败时自动退回 IndexedDB / localStorage。

## 已知限制

- **HEVC 片源**：WebView 的 MSE 对 HEVC 的支持取决于机型与 ROM。服务端 remux 是 copy 不转码，H.264 没
  问题，HEVC 可能只有声音。验证方法：手机浏览器直接打开页面播一集。
- **APK 下载**：壳把 `/download/*` 交给系统浏览器或下载器，不申请安装权限，用户需在通知栏点开安装。
- **未配对时的 401**：接口请求被拒时页面不会自动跳回配对，壳只能从主文档错误或证书不匹配发现。清除应用
  数据可强制重新配对。
- **相册写入**：只在 Android 10 及以上生效；更低版本需要存储权限，壳为了不在截图时弹权限框只写剪贴板。
