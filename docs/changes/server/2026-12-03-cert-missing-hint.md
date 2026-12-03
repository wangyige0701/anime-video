# 证书缺失的报错按运行身份给出可粘贴命令

- 日期：2026-12-03
- 模块：server
- 类型：修复
- 涉及模块：server（证书模块、配置文档）

## 背景

新机器装完桌面应用后第一次启动，托盘调用 CLI `start` 失败：

```
CertificateError: HTTPS 证书缺失（C:\Users\Administrator\AppData\Local\Anime Video\certs）
请先执行 `pnpm server cli cert create` 签发证书；
```

提示语是给开发态写的。装好的机器上只有 `{app}\runtime\node.exe` 与 `{app}\server\cli.js`，
既没有 pnpm 也没有源码目录，照抄这条命令只会得到「'pnpm' 不是内部或外部命令」。
用户看到的是一个不可能执行成功的修复建议。

## 目标与取舍

只修「怎么说」，不修「做什么」：签发仍然只由显式命令触发，启动与打包都不生成证书——证书是这台机器的一份状态，
启动时静默生成会让手机上信任过的那套 CA 在某个升级后被悄悄替换。

错误信息按运行身份分两套，用 `ANIME_VIDEO_DESKTOP` 判断（桌面端启动 CLI 时设置的就是它）：

- 开发态：`pnpm server cli cert create` / `pnpm server cli cert install`；
- 安装态：`"{app}\runtime\node.exe" "{app}\server\cli.js" cert create`，`{app}` 由 `getServerRoot()` 上一级推出。

## 涉及文件

| 文件                       | 改动                                                                       | 原因                                                          |
| -------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `server/src/cert/index.ts` | 新增 `describeCertificateCommands()`，`loadServerCredentials()` 用它拼提示 | 让报错里的命令能直接粘贴执行                                  |
| `test/server/cert.test.ts` | 新增 1 条，断言两种身份下的命令                                            | 防止以后又把 pnpm 写死                                        |
| `docs/configuration.md`    | 新增「安装版的 CLI」                                                       | 说明 `ANIME_VIDEO_DESKTOP=1` 不能省，以及首次启动报错的正常性 |

## 实现要点

- 路径一律用 `path.join` 拼，不写死盘符；`getServerRoot()` 在源码态是 `server/`、编译后是
  `dist/server/`、安装后是 `{app}\server/`，上一级正好是三种身份各自的根目录。
- 提示里同时给 `create` 与 `install` 两条：只签不注册，浏览器仍然会报不受信任，用户还得再查一次命令。
- 原有「或把 server.protocol / web.protocol 改为 http」保留，作为不想折腾证书时的退路。

## 行为变化与兼容性

- 报错信息变长（多两行命令），`CertificateError` 的 `code` 与类型不变。
- 开发态文案从「执行 cert create」扩成两条命令，命令本身没变，已有脚本/文档不受影响。
- 不改变任何签发逻辑与目录规则。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run test/server/cert.test.ts` 10 条通过（新增用例分别断言开发态出现 `pnpm server cli cert create`、
  安装态出现 `runtime\...\node.exe` 与 `cert install`）。
- 用装好的 `D:\动画管理服务` 实跑：`ANIME_VIDEO_DESKTOP=1 node.exe server\cli.js cert status` 正确指向
  `%LOCALAPPDATA%\Anime Video\certs`；`cert create` 成功签发（CA 至 2036、服务器证书至 2027-03-03，
  SAN 为 localhost / 127.0.0.1 / ::1 / 192.168.10.6）。
- **未验证**：`cert install` 会弹出系统信任确认框，没有在自动化里执行，由用户手动点击。

## 关联文档

- `docs/configuration.md` 的「安装版的 CLI」
- `docs/android-shell-analysis.md` 第四节的「签发与注册都由命令触发」
