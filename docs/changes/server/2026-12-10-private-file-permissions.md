# 安全性：凭据文件的权限收紧到「只有当前用户」

## 背景

全项目排查时报出的第二条：`server/settings.json` 里有完整的 AI 密钥，`certs/ca.key`
是明文 CA 私钥，两者的文件权限都是**默认（继承）**。在 Windows 上实测：

```
> icacls server\settings.json
S-1-5-21-…(I)(M)
WANG02\CodexSandboxUsers:(I)(M)
BUILTIN\Administrators:(I)(F)
NT AUTHORITY\Authenticated Users:(I)(M)
BUILTIN\Users:(I)(RX)
```

`(I)` 表示继承自父目录。也就是说同一台机器的**其它账户**能读走 AI 密钥；而 CA 私钥
一旦被读走，配合 `cert install` 之后受信任的 CA，就能对本机 HTTPS 做中间人——
这正是「影响设备安全」的那一类，只是它不通过网络暴露。

## 做了什么

### 一个工具函数

新增 `server/src/utils/private-file.ts`：

- `restrictFileToOwner(target)`：Windows 执行
  `icacls <file> /inheritance:r /grant:r <域\用户名>:F`（去掉继承 ACE，只留当前账户
  完全控制）；其它平台 `chmod 0600`。
- 账户名取 `USERDOMAIN\USERNAME`，避免域账户与本机同名账户指错人；两个变量都没有时
  放弃而不是猜名字。
- **失败只返回 `false`，不抛错**：FAT32/exFAT、网络共享不支持 ACL，精简系统可能没有
  `icacls`，这些都不该让「保存设置」失败。与 `markHidden()` 同一套取舍。

### 三处写盘点都接上

| 文件 | 位置 | 为什么 |
| --- | --- | --- |
| `settings.json` | `src/settings/store.ts`：`readSettings()` 首次读 + `updateSettings()` 每次保存 | AI 密钥、下载器密码 |
| `certs/ca.key` / `server.key` | `src/cert/index.ts` 的 `writeSecret()`，另导出 `restrictCertificateKeys()` | CA 私钥可做本机 HTTPS 中间人 |
| `pairing.json` | `src/pairing/store.ts` 的 `persist()` | 当前配对码是明文（5 分钟有效） |

两点细节：

- **必须每次落盘后都收紧，不能只在创建时设一次**。落盘流程是「写临时文件 → rename」，
  rename 出来的新 inode 的 mode 与 ACL 都是默认值——`writeFile(..., { mode: 0o600 })`
  只在创建那一刻有效，这是 POSIX 侧原本也存在的漏洞。
- `restrictCertificateKeys()` 额外在 `cert create` 结束与桌面端启动
  （`cli/ensure-certificates.ts`，证书齐全分支）各调一次：老版本创建的私钥这次不会重签，
  只能在启动时补收紧。`settings.json` 靠 `readSettings()` 的首次读补，不必等用户再保存。

## 存量文件

本机已存在的 8 个凭据文件已按同一规则收紧（只改 ACL，内容未动）：

- `server/{settings.json,pairing.json,certs/ca.key,certs/server.key}`
- `%LOCALAPPDATA%\Anime Video\{settings.json,pairing.json,certs/ca.key,certs/server.key}`

收紧后 `icacls` 只剩 `WANG02\Administrator:(F)`，`settings.json` 仍能正常读出
（`ai.baseUrl = https://api.deepseek.com`，密钥尾部 `3a3c` 未变）。

## 验证

- `server/test/private-file.test.ts`（5 个用例）：收紧后本人仍能覆盖写与读取（防把自己
  锁在外面）、目标不存在返回 `false` 不抛错、重复调用幂等、POSIX mode 收到 0600，
  以及 Windows 上断言输出里**不再有 `(I)`** 且当前账户仍在列表里。
- 同批重跑：`server/test/ensure-certificates.test.ts`、`test/server/app-token.test.ts`、
  `test/server/ai-config.test.ts` 全通过；`tsc`、`check-undefined`、`git diff --check` 通过。

## 没做

- 没有把 `.data/library.json`、`downloads.json` 一起收紧：那是片库元数据与任务表，
  不是凭据（不含密钥），收紧只会在 NAS/网络盘上多一类失败。
- 没有实测「另一个 Windows 账户读不到」：本机没有第二个账户可用，所以用 `(I)` 继承
  标记作判据。等你在有第二个账户的机器上验证更直接。
