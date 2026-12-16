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

1. **Gradle 需要一个 JDK 17–22，推荐 21**。注意：Android Studio 2026 自带的 JBR 是 **JDK 25**，不能直接给
   Gradle 8.9 用——Gradle 官方兼容矩阵里 JVM 25 是「尚不支持运行 Gradle」，实际表现是启动阶段就报
   `Unsupported class file major version 69`。
2. **不用去官网装 JDK**，在 Android Studio 里下载即可，不写系统 PATH：
   `Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK → Download JDK`，
   选 **21**（Vendor 随意，JetBrains Runtime 或 Temurin 都行），下载后自动装到 `~/.jdks`。
3. 用 Android Studio **打开 `android/` 目录**，不要打开仓库根目录——根目录是 pnpm 工作区，没有 Gradle 配置。
4. **仓库自带 Gradle wrapper**，不需要额外装 Gradle：`./gradlew` 会按
   `gradle/wrapper/gradle-wrapper.properties` 自动下载 Gradle 8.9（已指向腾讯云镜像，国内十几秒）。
5. `local.properties`（`sdk.dir`）由 Android Studio 自动生成，不入库。本机 SDK 已有 `platforms/android-35`，
   `compileSdk 35` 直接可用；`buildToolsVersion` 指定为已装的 `36.0.0`，免得首次构建再去下一个 35。
6. 依赖仓库在 `settings.gradle.kts` 里优先走阿里云镜像（`google` / `gradle-plugin` / `public`），
   镜像缺件时自动回落到官方源。首次构建约下载 700–900MB，之后走缓存。

### 命令行构建（不打开 Android Studio）

```bash
export JAVA_HOME="/d/Program Files/Android/jdks"   # 必须是 17–22，不能用 AS 自带的 JBR 25
export GRADLE_USER_HOME="/d/DevTools/gradle-home"  # 缓存放 D 盘，避免占 C 盘
cd android
./gradlew :app:assembleDebug      # → app/build/outputs/apk/debug/本地动画-debug.apk
./gradlew :app:assembleRelease    # → app/build/outputs/apk/release/本地动画.apk（已签名，可直接装）
```

`GRADLE_USER_HOME` 里可以放一份 `gradle.properties` 配代理（`systemProp.https.proxyHost` 等），
那属于本机配置，不要写进仓库的 `gradle.properties`。

`minSdk 26`（Android 8.0）/ `targetSdk 35`。只依赖 `androidx.core` 与 `androidx.activity`，release 开
启 R8 后约 210KB（debug 约 2.9MB，主要差在未混淆的 Kotlin 运行时）。

## 跟桌面安装包一起发布

桌面端的 `pnpm build` 已经包含安卓这一步，不需要单独去 Android Studio 里出包：

```bash
pnpm build:android     # 只出 APK
pnpm build             # 完整链路：web -> server -> APK -> desktop -> runtime -> 安装程序
```

`build-android.mjs` 做的事：

1. 用 `android/gradlew assembleRelease` 构建，JDK 依次取 `JAVA_HOME` -> `android/gradle.properties` 的
   `org.gradle.java.home` -> 常见安装位置（`D://Program Files\Android\jdks`、Android Studio 的 JBR、`~/.jdks`），
   并且**真的问一次版本**——Gradle 8.9 只认 17-22，AS 自带的 JBR 25 会直接报 `Unsupported class file major version 69`；
2. 产物复制到 `dist/android/本地动画.apk`（手动取用）和 `dist/server/download/本地动画.apk`；
3. 按 `app/build.gradle.kts` 的 `versionName` 写 `dist/server/download/version.json`，更新说明可用
   `ANDROID_RELEASE_NOTES` 覆盖。

`build-installer.mjs` 会把 `dist/server` 整个搬进安装目录，于是它变成 `{app}\server\download`：**装好之后
`https://<主机>:47823/download/` 就能直接下到 APK**。服务端找包的顺序是「应用数据目录 -> 服务端目录」，
所以装完之后往 `%LOCALAPPDATA%\Anime Video\download` 丢一个新包会立刻生效，不用再重装。

没配好 JDK 的机器上，整条链会停在安卓这一步（不会静默跳过，否则会以为打进去了）。临时只要桌面端：

```bash
SKIP_ANDROID=1 pnpm build     # cmd: set SKIP_ANDROID=1 && pnpm build
```

## APK 签名

`release` 复用 `debug` 签名（`app/build.gradle.kts` 里的 `signingConfig = signingConfigs.getByName("debug")`），
因此 `assembleRelease` 产出的是**可直接安装**的包，不需要事先准备 keystore。这是按「只给自己装」的前提做的取舍。

- 用的 key：`~/.android/debug.keystore`（Windows 上是 `C:\Users\<用户名>\.android\debug.keystore`），
  alias `androiddebugkey`，口令固定 `android`，证书 DN 是 `CN=Android Debug`。
  指纹用 `apksigner verify --print-certs 本地动画.apk` 复核（当前 SHA-256 以 `b063996c` 开头；`debug.keystore`
  一旦重新生成就会变）。
- release 与 debug 两个包签名相同、`applicationId` 相同，可以互相覆盖安装（`adb install -r`）。

**这个 keystore 文件值得备份。** 它由 Android 工具链在缺失时自动生成，换电脑、重装 SDK、清理用户目录都可能
让它重新生成。指纹一变，手机上已装的旧版就装不上新包（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`），只能卸载
重装，数据随卸载清空（片库索引、服务端地址、配对 token 全部要重来）。复制一份到网盘或另一台机器即可规避。

### 要分发给别人之前

必须换成正式 keystore，且**必须在第一次把包发给别人之前**完成——已经有人装了 debug 签名版之后再换，
所有人都得卸载重装。

```bash
keytool -genkeypair -v -keystore release.jks -alias animevideo \
  -keyalg RSA -keysize 2048 -validity 36500 \
  -dname "CN=Local Anime, O=anime-video, C=CN"
```

然后在 `build.gradle.kts` 里声明 `signingConfigs` 并把 `release` 的 `signingConfig` 指向它，口令从
`keystore.properties`（记得加进 `.gitignore`）或环境变量读，不要写进仓库。`.jks` 文件与两个口令都要保管好：
keystore 没有「找回口令」这回事，丢了只能重新签发，等价于让所有人重装。

另外应用商店一律拒收 debug 签名包。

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

**更新 APK（覆盖安装，同签名）不需要重新配对**：配对凭据保存在应用私有的 SharedPreferences（token 用
Android Keystore 加密），覆盖安装不会清数据与 Keystore 条目。卸载重装或清除应用数据会同时清掉两者，
属于系统行为，必须重新输入配对码（不要用设备指纹自动免配对，原因见
`docs/changes/android/2026-12-16-android-recovery-pairing.md`）。

## 换电脑 / 换 IP / 重签证书 / 切换服务端

页面能打开时想换服务端（例如同时开着正式服务与开发服务，App 连到了另一个端口）：在 App 的
「设置 → 连接」里点「切换服务端 / 重新配对」回到连接页；同一页也有「重新加载页面」用于失败后复位。
正式与开发服务同时在线时，连接页会按端口列出两台，已配对的那台排在最前并标注「已配对」。

IP 变了连不上时，App 给出错误页，点「重新发现服务」回到连接页；也可以在系统设置里清除应用
数据。电脑侧换 CA 后必须重新配对——指纹变了，固定校验会直接拒绝，这是设计如此。

## 与网页端的契约

页面通过 `window.__APP_NATIVE__` 使用原生能力，普通浏览器里这个对象不存在，所有调用点都会退回浏览器
API（见 `web/src/native/bridge.ts`）。桥方法一律**同步返回 JSON 字符串**：

| 方法                   | 入参                 | 返回                 |
| ---------------------- | -------------------- | -------------------- |
| `platform()`           | —                    | `"android"`          |
| `appVersion()`         | —                    | 版本号字符串         |
| `saveImage(base64)`    | 不含 `data:` 前缀    | `{ ok, gallery }`    |
| `keepScreenOn(on)`     | 布尔                 | `{ ok }`             |
| `getBrightness()`      | —                    | `{ ok, value }`      |
| `setBrightness(v)`     | 0..1，负数交还系统   | `{ ok }`             |
| `setStatusBarColor(c)` | `#RRGGBB`            | `{ ok }`             |
| `dbExec(payload)`      | `{ statements: [] }` | `{ ok, statements }` |
| `dbQuery(payload)`     | `{ sql, args }`      | `{ ok, rows }`       |

系统栏：全屏播放进 `hideSystemBars()`（`decorFits=false` + 隐藏系统栏 + 刘海 SHORT_EDGES），
退出必须走 `showSystemBars()`，它会把 `decorFits` 恢复成 `true`、刘海模式恢复 `DEFAULT`。
**只 `show()` 系统栏不恢复布局**，否则整个应用会一直停在 edge-to-edge，页面顶栏被状态栏压住。
Android 15（API 35）起 targetSdk 35 被强制 edge-to-edge，`values-v35/themes.xml` 用
`android:windowOptOutEdgeToEdgeEnforcement` 退出该强制；公共属性在 `Theme.AnimeVideo.Base`。

反方向调用：壳按下返回键时执行页面注册的 `window.__APP_HANDLE_BACK__()`（`web/src/native/back.ts`），
返回 `true` 表示页面已经处理（嵌套路由回退、关闭播放器）；返回 `false` 或页面没注册时，壳在 2 秒内
第二次按下才真正退出，第一次只 Toast「再按一次退出」。底部标签切换用 `replace`，所以停在标签页时
没有上一页，物理返回不会在标签之间来回退。

数据库桥不实现表结构：页面启动时把 `schema-parser` 生成的 DDL 发过来，两端共用同一份来源。存储优先走
原生 SQLite，桥不可用或打开失败时自动退回 IndexedDB / localStorage。

## 构建验证

`./gradlew :app:assembleDebug` 与 `:app:assembleRelease` 均通过（Gradle 8.9 + JDK 21 + AGP 8.7.3）。
产物：debug **2.9MB**、release（R8 + shrinkResources）**212KB**，`apksigner verify` 通过（debug 签名）；
`aapt2 dump badging` 确认 `application-label = 本地动画`、
`launchable-activity = MainActivity`、`minSdk 26`、`targetSdk 35`、四项权限齐全；`classes.dex` 里
`saveImage` / `dbExec` / `dbQuery` / `keepScreenOn` / `getBrightness` / `setBrightness` / `setStatusBarColor` / `__APP_NATIVE__` 都在，未被 R8 裁掉。

**尚未在真机上运行**，所以 SSL 错误是否覆盖 XHR、自定义 scheme 外跳、全屏交互这三点仍属未验证，
见 `docs/changes/android/2026-12-01-shell.md`。

## 已知限制

- **HEVC 片源**：WebView 的 MSE 对 HEVC 的支持取决于机型与 ROM。服务端 remux 是 copy 不转码，H.264 没
  问题，HEVC 可能只有声音。验证方法：手机浏览器直接打开页面播一集。
- **APK 下载**：壳把 `/download/*` 交给系统浏览器或下载器，不申请安装权限，用户需在通知栏点开安装。
- **token 失效时的 401**：接口返回 401 后页面会立刻切到配对页；在壳内网页配对成功后会把新 token 回写
  到原生存储，重启也不会再被旧 token 覆盖回配对页。
- **相册写入**：只在 Android 10 及以上生效；更低版本需要存储权限，壳为了不在截图时弹权限框只写剪贴板。
