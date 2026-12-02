# release 复用 debug 签名，产物变为可直接安装

## 背景

上一轮把 APK 产物名改成 `本地动画.apk` 时，`assembleRelease` 出的包**没有签名**——`build.gradle.kts` 的
`buildTypes.release` 里没有 `signingConfig`，AGP 产出的是未签名包。`adb install` 报：

```
Failure [INSTALL_PARSE_FAILED_NO_CERTIFICATES: Scanning Failed.: No signature found in package of version 2 ...]
```

或者说缺 `META-INF/MANIFEST.MF`。后果不只是「装不上」：`release` 开着 `isMinifyEnabled` 与
`isShrinkResources`，包装不进去就没法验证 R8 混淆后的实际运行情况，等于正式包整条路径都没被跑过。

## 决定

**只给自己装，复用 debug 签名**，不引入 keystore 文件。

```kotlin
release {
    isMinifyEnabled = true
    isShrinkResources = true
    proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    signingConfig = signingConfigs.getByName("debug")
}
```

理由：自用场景下「key 变了要卸载重装」的成本就是重配一次服务端地址与配对码，不值得为此引入一个需要长期
保管的口令文件。而 `release` 与 `debug` 的 `applicationId` 相同，签名一致后两个包还能互相覆盖安装，
调试与正式之间切换不需要卸载。

## 代价与边界

`debug.keystore` 由 Android 工具链在缺失时自动生成（本机在 `C:\Users\Administrator\.android\debug.keystore`，
2.6KB，2025-09-26 创建），alias `androiddebugkey`、口令固定 `android`、证书 DN `CN=Android Debug`。
它不属于「需要长期保管」的文件，换电脑或重装 SDK 都可能重新生成，指纹一变，手机上已装版本就装不上新包。

因此：

- **要分发给别人之前必须换成正式 keystore**，而且必须在第一次给出包之前——已经有人装了 debug 签名版
  之后再换，所有人都得卸载重装（`INSTALL_FAILED_UPDATE_INCOMPATIBLE`），数据随卸载清空。
- 应用商店一律拒收 debug 签名包。
- 备份 `~/.android/debug.keystore` 就能规避大部分风险，成本是复制一个 2.6KB 的文件。

迁移步骤写在 `android/README.md` 的「APK 签名 / 要分发给别人之前」。

## 验证

`./gradlew :app:assembleRelease` BUILD SUCCESSFUL（52s），产物 `本地动画.apk` 212KB。

```
$ apksigner verify --verbose --print-certs 本地动画.apk
Verifies
Verified using v2 scheme (APK Signature Scheme v2): true
Number of signers: 1
Signer #1 certificate DN: C=US, O=Android, CN=Android Debug
Signer #1 certificate SHA-256 digest: b063996c1a37c9273e19c2d9788a92c2322fcef114f53c8f967945fd38a4a1b1
Signer #1 key algorithm: RSA (2048 bits)
```

`aapt2 dump badging` 确认 `package: name='com.animevideo.shell'`、`application-label:'本地动画'`、
`launchable-activity: name='com.animevideo.shell.MainActivity'`、`targetSdkVersion:'35'` 不变。

未在真机安装（模拟器已关闭），只做到「签名校验通过 + 清单正确」这一层。

## 顺带修的文档腐化

上一轮改产物名时漏了同步，这些是**当时就已经错了**的值，不是本次引入：

| 位置                           | 原内容                                       | 现在                                              |
| ------------------------------ | -------------------------------------------- | ------------------------------------------------- |
| `android/README.md` 命令行构建 | `app-debug.apk` / `app-release-unsigned.apk` | `本地动画-debug.apk` / `本地动画.apk`             |
| `android/README.md` 依赖说明   | 「release 开启 R8 后包体约 1–1.5MB」         | 约 210KB（实测 212KB），debug 2.9MB               |
| `android/README.md` 构建验证   | 「debug 2.1MB、release 91KB」                | debug 2.9MB、release 212KB（图标转 webp 后）      |
| `AGENTS.md` 命令行预览         | `adb install -r .../app-debug.apk`           | `.../本地动画-debug.apk`，并补 release 已签名说明 |

`android/README.md` 新增「APK 签名」一节，记录用的 key、指纹、备份建议与迁移路径。
