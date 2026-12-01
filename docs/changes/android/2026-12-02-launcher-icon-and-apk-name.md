# 启动图标改用桌面产物那张图，APK 产物名统一为「本地动画」

## 图标

源文件是 `desktop/assets/icon.png`（1254×1254，RGB 无透明通道），桌面产物用的就是它。
把它按 Android 的两种图标形态各生成一套：

| 用途 | 路径 | 尺寸（dp → px） |
| --- | --- | --- |
| 自适应图标前景 | `mipmap-{mdpi…xxxhdpi}/ic_launcher_foreground.webp` | 108dp → 108 / 162 / 216 / 324 / 432 |
| 传统方形图标（API < 26 与部分启动器预览） | `mipmap-{mdpi…xxxhdpi}/ic_launcher.webp` | 48dp → 48 / 72 / 96 / 144 / 192 |

生成命令（ffmpeg + libwebp）：

```bash
ffmpeg -i desktop/assets/icon.png -vf "scale=432:432:flags=lanczos" \
  -c:v libwebp -quality 88 -compression_level 6 -frames:v 1 ic_launcher_foreground.webp
```

**为什么用 webp**：第一版直接输出 PNG，`assembleRelease` 从 91KB 涨到 876KB——图标本身
占了 785KB，而整个壳只有一百多 KB。同样的图转 webp（quality 88）后总占用降到 136KB，
release 回落到 **208KB**，肉眼看不出差别。

**关于裁切**：自适应图标的前景铺满 108dp 画布，由 launcher 按自身形状（圆形/圆角方形/水滴）
裁掉外圈。实测裁成圆形后人物脸部、头顶发饰、下巴都在可视区内，不需要额外内缩；
所以没有做「缩到 72dp 安全区」那种留一圈透明边的处理。

其余改动：

- 删除 `drawable/ic_launcher_foreground.xml`（原来用两段半圆弧 + 播放三角自绘的矢量图），
  避免与同名位图资源并存时按密度选到矢量；
- `mipmap-anydpi-v26/ic_launcher.xml` 与 `ic_launcher_round.xml` 的 `foreground` 改指
  `@mipmap/ic_launcher_foreground`；
- `colors.xml` 新增 `ic_launcher_background` = `#CEADC8`（源图平均色）。前景不透明时看不到它，
  只在 launcher 裁得更激进时露出，避免出现一圈深色边；
- 清单补 `android:roundIcon="@mipmap/ic_launcher_round"`，圆形启动器会走对应资源。

## 产物名

- `app_name` 由 `Anime Video` 改为 `本地动画`（`aapt2 dump badging` 校验：
  `application-label:'本地动画'`）；
- `android/app/build.gradle.kts` 增加 `androidComponents` 钩子，把输出文件名改成
  `本地动画.apk` / `本地动画-debug.apk`（debug 加后缀，避免两个包在同一个 `outputs/` 目录互相覆盖）。

只改输出文件名，`applicationId` 仍是 `com.animevideo.shell`，升级覆盖不受影响。

**服务端下载页没有改动**：`server/src/download/info.ts` 固定取数据目录下的 `app.apk`，
部署时把 `本地动画.apk` 拷过去并按 `app.apk` 存放即可。

## 验证

- `./gradlew :app:assembleRelease :app:assembleDebug` 均 BUILD SUCCESSFUL；
- `本地动画.apk` 208KB、`本地动画-debug.apk` 2.9MB；
- `aapt2 dump badging`：`label='本地动画'`，`icon='res/mipmap-anydpi-v26/ic_launcher.xml'`；
- `aapt2 dump resources`：`mipmap/ic_launcher` 与 `mipmap/ic_launcher_foreground` 各 5 个密度
  都指向 webp，资源未被 `shrinkResources` 误删。

## 已知事项

- release 包**没有签名**（`build.gradle.kts` 里本就没有 `signingConfigs`），
  `apksigner verify` 报 `Missing META-INF/MANIFEST.MF`。要装到手机上请用 debug 包，
  或提供 keystore 后补签名配置——不要随意改用 debug 签名，那会让后续正式签名无法覆盖升级。
- 模拟器已关闭，图标在真实 launcher 上的裁切效果未实机验证，只做了静态资源与圆形裁切预览。
