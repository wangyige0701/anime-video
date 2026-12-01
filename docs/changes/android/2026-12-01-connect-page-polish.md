# 连接页视觉重做：层次、可点性、指纹折叠与配对码说明

- 日期：2026-12-01
- 模块：android
- 类型：优化

## 背景

首次连接页在手机上打开后有三个明显问题：

1. **分不清哪里能点**：「搜索局域网服务」原来是和列表项同一个灰底圆角块，看起来像一块只读区域；下面「连接」按钮也是灰底，页面里没有任何一个元素有强调色。
2. **输入区风格不一致**：两个 `EditText` 用的都是系统默认下划线背景，与卡片、按钮的圆角风格打架；「手动输入」标题和输入框贴得太近，中间没有过渡。
3. **配对码卡片信息没有收口**：95 个字符的证书指纹整段铺开占四行，把配对码输入框和按钮压到很下面；「配对码从哪来」的说明文案 `pair_help` 早就写好却根本没显示，用户走到这一步必然卡住。

另外状态行只有一种弱化色，「正在连接…」和「连接失败：…」长得一样，出错时分辨不出来。

## 目标与取舍

**结构不动，只做视觉层次**：三步（搜索 / 手动 / 配对）仍然同屏，不引入 Fragment 或导航库。壳只有两个界面，为几屏表单上组件库不划算（`Ui.kt` 的注释已经写明这个决定）。

**强调色只给真正的主操作**：搜索与「连接」「配对并进入」都改成 48dp 高、12dp 圆角，但搜索走**主题色描边**（次要），后两个走**主题色实心**（主要）。这样首次用户先注意到搜索，手动输入作为备选保持克制。

**指纹默认折叠**：单行 + 中间省略（保留首尾几组便于人眼比对），点一下展开 8 行。展开状态不持久化——下次进配对页重置为一行，避免留下一个撑开的卡片。

**配对码说明必须出现在配对卡片里**：`pair_help` 从「通过设置页或 CLI 查看」改成明确的 `pnpm server cli pair code`，并写明有效期与一次性。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `android/app/src/main/java/com/animevideo/shell/ConnectActivity.kt` | 重建布局与样式函数：`outlineButton`、`orDivider`、指纹折叠、配对码输入样式、`matchWrap(height)` | 层次与可点性 |
| `android/app/src/main/java/com/animevideo/shell/Ui.kt` | 新增 `fieldBackground()` | 输入框换成圆角面板，去掉系统下划线 |
| `android/app/src/main/res/values/colors.xml` | 新增 `shell_danger` | 状态行区分错误 |
| `android/app/src/main/res/values/strings.xml` | `manual_hint`/`manual_example`/`pair_hint`/`pair_help`/`pair_fingerprint_hint` 重写 | 端口含义与配对码来源写清楚 |

## 实现要点

- **「或」分隔**：搜索与手动输入是并列的两条路，原来上下紧挨着、没有过渡，容易被读成「先填 IP 再点搜索」。加一条两侧细线 + 居中「或」，把两条路分开。
- **按钮高度用 `LayoutParams.height = 48dp` + `minHeight/minimumHeight = 0` + `stateListAnimator = null`**：系统 `Button` 自带 48dp 最小高、内边距与点击阴影，不关掉就压不到 48dp 以内，圆角也会被阴影带偏。
- **输入框 `background = fieldBackground()`** 直接替换掉默认下划线 drawable，`gravity = CENTER_VERTICAL` + 固定 48dp 高保证单行文字垂直居中。
- **配对码输入**：`InputFilter.LengthFilter(6)` 在输入层就限死，`letterSpacing = 0.3f` + 22sp 居中，配合数字键盘更像验证码格；原来的校验只在提交时提示。
- **指纹折叠**：`maxLines` 在 1 与 8 之间切换、`ellipsize` 在 `MIDDLE` 与 `null` 之间切换；`showPairing()` 每次进来都重置成折叠态。
- **目标地址分行**：`目标：host` 与 `Web 47823 · 接口 47824` 两行。连错端口是最常见的失败原因，把两个端口都摊开比只显示一个更有用。
- **状态色**：`setStatus(text, error)`，四处失败提示改传 `error = true`（红色），过程提示仍是弱化色。

## 行为变化与兼容性

- 功能路径不变：搜索、手动输入、配对码提交的调用链一行没改。
- 视觉上：页面上下留白从 48/32 改为 36/40，各区块间距统一为 20–24dp；所有可点元素高度统一 48dp 以上。
- 「手动输入」提示改为说明端口含义：不填按 47824，也就是**接口端口**，Web 端口自动取 47823。
- 指纹默认不可见全文，需要点一下——这一点属于取舍：安全提示仍然在，但不占版面。

## 验证

- `./gradlew :app:assembleDebug` BUILD SUCCESSFUL。
- `adb install -r` 成功后重启，`dumpsys window windows` 中连接页窗口为 `[0,0][900,1600]` 竖屏。
- **未做视觉确认**：MuMu 该虚拟显示的 `screencap` 输出全黑，布局细节（按钮高度、卡片间距、折叠指纹的省略位置）需要在实际窗口里目视。

## 关联文档

- `docs/changes/android/2026-12-01-shell.md`
- `docs/changes/android/2026-12-01-portrait-lock.md`
