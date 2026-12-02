# 打包时一并产出 APK，并随安装包分发

- 日期：2026-12-02
- 模块：shared
- 类型：功能
- 涉及模块：shared（根构建脚本）、server（下载目录解析）、android（构建说明）

## 背景

服务端的下载页已经能分发任意 `.apk`，但包必须**人工**拷到数据目录才存在：桌面端 `pnpm build` 只产出
安装程序，APK 要单独去 `android/app/build/outputs/apk/release/` 里拿，再改名/拷贝到
`%LOCALAPPDATA%\Anime Video\download`。装到一台没碰过的机器上，下载页永远显示「尚未提供安装包」，
相当于「电脑上装好服务、手机扫码下包」这条最容易走的路断在第一环。

## 目标与取舍

1. **一条命令出全套**：`pnpm build` 结束时，安装程序里已经带着 APK，装完就能在
   `https://<主机>:47823/download/` 下到。
2. **不破坏热替换**：仍然允许把新包丢进数据目录立刻生效，不用重装。
3. **不静默降级**：没配好 JDK 的机器上，安卓这一步要**明确失败**并给出处理方式；否则「打出来了但没带包」
   比报错更难发现。

分发位置的取舍：不把 APK 放进数据目录（安装器不该往用户数据目录写业务文件，卸载也不会清理），
而是放进 `dist/server/download/`。`build-installer.mjs` 本来就把 `dist/server` 整体搬进 `{app}`，
于是它自然落成 `{app}\server\download`，随安装、随更新、随卸载，不需要动 Inno 脚本。

服务端找包改成「数据目录 → 服务端目录」，第一个有包的胜出：既保留数据目录热替换的优先级，
也让刚装好的机器有兜底。

## 涉及文件

| 文件                                                      | 改动                                         | 原因                                                                                 |
| --------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------ |
| `build-android.mjs`                                       | 新增                                         | 构建 release APK，复制到 `dist/android` 与 `dist/server/download`，写 `version.json` |
| `package.json`                                            | 新增 `build:android`，串进 `build`           | 一条命令出全套                                                                       |
| `server/src/download/info.ts`                             | 候选目录列表与优先级；`sourceDirectory` 字段 | 数据目录为空时回退到随包目录                                                         |
| `build-installer.mjs`                                     | 构建完成后提示安装包是否带 APK               | 避免「以为带上了」                                                                   |
| `test/server/download.test.ts`                            | 3 条兜底用例                                 | 守住优先级与版本配对不对齐                                                           |
| `docs/configuration.md`、`AGENTS.md`、`android/README.md` | 同步目录与命令                               | 文档跟行为一起改                                                                     |

## 实现要点

- **JDK 探测**：`JAVA_HOME` → `android/gradle.properties` 的 `org.gradle.java.home` → 常见安装位置
  （`D:\Program Files\Android\jdks`、Android Studio 的 JBR、`~/.jdks`）。每一项都跑一次 `java -version`
  验版本，只接受 17–22：Android Studio 2026 自带的 JBR 25 会在 Gradle 8.9 启动阶段直接失败。
- **调用 gradlew**：Windows 上 `gradlew` 是 `.bat`，用 `spawn(..., { shell: true })` 交给系统拼命令行。
  手写 `cmd /c "..."` 会被 Node 再包一层引号，变成把整串当字面量去找。
- **Kotlin 编译**：固定 `-Pkotlin.compiler.execution.strategy=in-process`，绕开本机 Kotlin daemon
  偶发崩溃；`GRADLE_USER_HOME` 沿用环境变量，未设置时用本机已有的 `D:\DevTools\gradle-home`。
- **挑产物**：只认 `outputs/apk/release/` 下的非 `-debug` APK，取 mtime 最新的；debug 包体积是正式包
  十几倍，误分发就是事故。
- **版本号**：从 `app/build.gradle.kts` 的 `versionName` 解析，保持与 APK 内一致；更新说明走
  `ANDROID_RELEASE_NOTES`，不写死。
- **version.json 的配对**：只从**包所在目录**读。数据目录里丢一个裸包，若借用随包目录的 `version.json`，
  页面会显示一个和文件对不上的版本号；测试里专门钉了这条。

## 行为变化与兼容性

- `pnpm build` 现在会调用 Gradle，耗时增加约 1 分钟（有缓存时），并要求本机能构建安卓。
  只要桌面端时用 `SKIP_ANDROID=1 pnpm build`，行为与之前一致（下载页显示未提供安装包）。
- 下载目录的解析从「一个」变成「两个」，`DownloadInfo` 新增 `sourceDirectory`（实际选中的目录，便于排查
  「为什么下的还是旧包」）；`directory` 仍表示数据目录，语义未变。
- 数据目录里的包优先级不变。**注意**：数据目录放过包之后会一直压过随包目录，想让安装更新换新 APK
  需要把它删掉（已写进 `docs/configuration.md`）。
- `/download/app.apk`、`/download/version.json` 的路径与响应结构不变，客户端无需改动。

## 验证

- `node build-android.mjs`：真实构建通过（`BUILD SUCCESSFUL in 1m 1s`），产出
  `dist/android/本地动画.apk` 与 `dist/server/download/本地动画.apk`（212 KB），`version.json` 为
  `{ "version": "1.0.0", "notes": "" }`。
- `node build-installer.mjs`：安装程序编译成功，日志输出「安装包已包含安卓安装包: 本地动画.apk」。
- 端到端回退：用 `ANIME_VIDEO_DATA_DIR` 指向空临时目录，把 APK 放到服务端目录后调用 `readDownloadInfo()`，
  `available: true`、`sourceDirectory` 为服务端 `download/`、SHA-256 正常计算。
- `pnpm exec vitest run test/server/download.test.ts`：21 条通过（含新增 3 条兜底用例）。
- **未验证**：把安装程序真正装进一台干净机器后从手机浏览器下载整包、以及安装器覆盖更新时数据目录已有
  旧包的实际表现。前者需要一次真实安装，后者依赖用户数据目录状态，均未在本轮执行。

## 关联文档

- `docs/configuration.md` 的「安装包下载」
- `AGENTS.md` 的「脚本与过滤器」「Web 与 API」
- `android/README.md` 的「跟桌面安装包一起发布」
