# 托盘面板增加「安装 HTTPS 证书」按钮

- 日期：2026-12-03
- 模块：desktop
- 类型：功能
- 涉及模块：desktop（面板、CLI 封装）

## 背景

服务端这一轮已经能做到「安装版首次启动服务时自动签发证书」，但**让系统信任它**这一步只能在命令行里做：

```bat
set ANIME_VIDEO_DESKTOP=1
"D:\...\runtime\node.exe" "D:\...\server\cli.js" cert install
```

新装的机器上浏览器打开 `https://localhost:47823` 只会得到「您的连接不是私密连接」。证书是这台机器自己签的，
用户看不见、也记不住这条命令。

## 目标与取舍

把「签发 + 信任」收进托盘面板的头部按钮，点一下就走完，不需要命令行。

- 按钮做成**幂等的一键操作**，按证书状态分三条路径：
    - 已信任 → 什么都不做，只提示「证书已受信任」，避免重复弹窗；
    - 已签发未信任 → 只调 `cert install`；
    - 还没签发（新机器、清过数据目录）→ 先 `cert create` 再 `cert install`。
- **不静默信任**：`cert install` 由 Windows 弹一次安全确认框，必须用户自己点「是」。按钮只是把命令搬到界面里，
  不绕过系统的确认。这一点不能自动化——换台机器没人知道该信任什么。
- 按钮常驻而不是「未信任才显示」：判断需要额外一次 CLI 查询，而常驻按钮点下去也是先查状态再决定，
  两种情况用户体验一致，代码也少一个状态位。

## 涉及文件

| 文件                   | 改动                                                                     | 原因                         |
| ---------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| `desktop/src/cli.rs`   | `certificate_state()` / `create_certificate()` / `install_certificate()` | 面板需要知道证书属于哪种状态 |
| `desktop/src/panel.rs` | 头部新增锁图标按钮、`install_certificate()` 方法                         | 入口与执行                   |

## 实现要点

- 状态解析自 `cert status --json` 的 `ca.exists` 与 `ca.trusted`：`trusted` 为 `null`（无法判断）按未信任处理。
- 执行放 `background_executor`，与服务的启停用同一个 `busy` 标志：`cert install` 会等用户点确认框，
  不能让 UI 线程同步等。
- 失败信息走 `compact_error`，和面板其它操作一致；成功提示「证书已受信任」。
- 按钮位置在刷新按钮左侧，锁图标（`Segoe Fluent Icons` 的 `E72E`），tooltip「安装 HTTPS 证书」。

## 行为变化与兼容性

- 面板头部多一个 28px 按钮，服务按钮的布局与尺寸不变。
- 已信任证书的机器点它不会弹窗（先查询再决定）。
- 非 Windows 平台 `cert status` 会报「不支持自动注册」，按钮只展示错误，不会破坏其它功能。

## 验证

- `cargo build --release --manifest-path desktop/Cargo.toml` 通过（受限环境需配合
  `WINRES_TOOLKIT_PATH`，见 `2026-12-03-winres-toolkit-env.md`）。
- 服务端侧的三条路径已有测试覆盖：`test/server/ensure-certificates.test.ts`（自动签发、不覆盖、锁）。
- **未验证**：真实托盘里的点击与系统确认框（需要人工在桌面会话里点一次）；证书已信任时按钮的实际提示文案。

## 关联文档

- `docs/configuration.md` 的「安装版的 CLI」
- `docs/changes/server/2026-12-03-desktop-auto-cert.md`（自动签发）
