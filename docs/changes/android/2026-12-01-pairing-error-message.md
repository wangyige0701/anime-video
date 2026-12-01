# 配对失败时区分「TLS 握手失败」与「证书指纹不符」

- 日期：2026-12-01
- 模块：android
- 类型：修复

## 背景

对 dev 态服务端（http + 3020/3021）点「配对并进入」，界面提示：

> 证书校验失败：服务器证书可能已重新签发

真实原因和证书毫无关系：壳固定用 `https://host:3020` 发起请求，而那个端口上跑的是明文 http，握手在 TLS 层就断了。`PairingClient.pair()` 捕获 `SSLException` 后统一映射成这一句，把「协议不对」「端口没起 https」「证书真的换了」三种情况混成了一条，排查方向被带偏。

## 目标与取舍

**保留 `CertTrust` 的精确文案，把兜底文案改准确**：指纹不符时 `CertTrust` 已经会抛 `CertificateException("证书指纹不匹配：期望 X，实际 Y")`，走的是 `Exception` 分支，信息完整。所以 `SSLException` 分支只需要说明「握手没建立」，并把最可能的原因（端口不是 https）点出来。

不改判定逻辑、不放松校验：这里只改提示，行为仍然是「指纹不符就拒绝」。

## 涉及文件

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `android/app/src/main/java/com/animevideo/shell/PairingClient.kt` | `SSLException` 分支文案改为带原始原因 + 协议提示 | 原文案误导排查方向 |

## 实现要点

- 文案带上底层 `message`（如 `Connection closed by peer`），同一句话既能提示方向，也保留了真实错误。
- 注释里写明「指纹不符走的是另一个分支」，避免后来者把这两种情况再合并回去。

## 行为变化与兼容性

- 只影响失败时的提示文本，成功路径、指纹校验、token 签发都不变。
- 明确的指纹不符提示仍是「证书指纹不匹配：期望 …，实际 …」。

## 验证

- `./gradlew :app:assembleDebug` BUILD SUCCESSFUL，`adb install -r` 成功。
- 未在设备上复现该失败路径（需要一次真实的 https/http 错配），文案正确性通过代码路径确认。

## 关联文档

- `docs/changes/android/2026-12-01-connect-auto-discovery.md`
- `docs/changes/android/2026-12-01-shell.md`
