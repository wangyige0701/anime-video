# 安装版首次启动服务时自动补证书

- 日期：2026-12-03
- 模块：server
- 类型：功能
- 涉及模块：server（CLI 启动链、证书模块）、shared（文档）

## 背景

新机器装完桌面应用，托盘点「启动服务」直接失败：

```
CertificateError: HTTPS 证书缺失（C:\Users\Administrator\AppData\Local\Anime Video\certs）
```

装好的机器里没有 pnpm、没有源码，用户要么照抄一条跑不通的命令，要么自己研究 `runtime\node.exe server\cli.js`
怎么拼参数。证书必须由应用自己的流程产生——手工在外部签一套，既容易签错数据目录，也绕过了应用的状态判断。

## 目标与取舍

- **由应用触发**：托盘点「启动服务」= `cli start`，在启动 worker 之前把证书补齐，用户不碰命令行。
- **不算「静默生成」**：仍然只由显式动作触发，打包、构建、仓库里都不带证书；沿用「证书是这台机器的一份状态」的约定。
- **绝不重复签发**，这是本轮的重点，三层保证：
    1. `readCertificateStatus().ready` 为真（CA 证书/私钥、服务器证书/私钥四个文件都在）时直接返回，一个字节都不写；
    2. 用独占创建的 `.creating` 锁文件（`flag: 'wx'`，由文件系统保证原子）挡住并发：托盘连点、脚本与托盘撞在一起时，第二个进程拿不到锁就直接返回，等下一次启动读现成的；
    3. 只缺一半时交给 `createCertificates()` 的「缺什么补什么」，它读的是成对的证书与私钥，不会覆盖已经完整的那一半。
- **不自动注册信任**：`cert install` 会弹系统确认框，在启动服务的瞬间弹窗比让浏览器提示一次不受信任更糟；CA 路径打印给用户，自己决定何时导入。

## 涉及文件

| 文件                                                                   | 改动                                 | 原因                                                       |
| ---------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------- |
| `server/cli/ensure-certificates.ts`                                    | 新增                                 | 就绪判断 + 锁 + 调用签发                                   |
| `server/cli.ts`                                                        | `start` / `restart` 在 invoke 前调用 | 桌面端就是靠这两条命令启动服务                             |
| `test/server/ensure-certificates.test.ts`                              | 新增 3 条                            | 开发态不动、锁生效、二次启动不覆盖                         |
| `docs/configuration.md`、`AGENTS.md`、`docs/android-shell-analysis.md` | 同步约定                             | 原文写的是「只由命令触发」，现在多了「首次启动补齐」这一条 |

## 实现要点

- 身份判断用 `ANIME_VIDEO_DESKTOP === '1'`（桌面端启动 CLI 时设置的就是它），开发态与 `pnpm server cli start` 完全不受影响。
- 协议判断：`server.protocol` 与 `web.protocol` 都是 http 时直接返回，明文部署不该被证书挡住。
- 签发成功时把证书目录与 CA 路径打到 stdout，桌面端日志里能看到。
- 锁文件在 `finally` 里删除；进程被强杀留下的 `.creating` 只影响自动补签（下一次启动会跳过），`cert create` 依旧可用。

## 行为变化与兼容性

- 安装版第一次 `start` 会多花几十毫秒签发，之后无额外开销（只 stat 四个文件）。
- 已经手动签过证书的机器行为不变：`ready` 为真直接返回。
- 证书过期、网卡变化不会自动续签（`needsRenew` 不触发补签），仍由 `cert renew` 处理——自动续签会把「什么时候换证书」的决定权从用户手里拿走。
- `restart` 同样会检查，保证「先装证书后重启」这类操作不用记特殊命令。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run test/server/ensure-certificates.test.ts` 3 条通过：开发态不生成；锁文件存在时返回 false 且不生成；安装态首次签发、二次返回 false 且 `server.crt` 的 mtime 不变。
- 真实链路（临时数据目录 + https + 端口 39998/39999）：首次 `cli start` 输出「已签发 HTTPS 证书」，服务起来后 `/download/` 返回 200；`stop` 后再 `start` 无签发输出，`ca.crt` / `server.crt` 的 mtime 保持首次那一秒。
- **未验证**：托盘 GUI 上的完整点击流程（Rust 端本机编不了，见上一轮记录），以及 Windows 强杀进程留下锁文件后的表现。

## 关联文档

- `docs/configuration.md` 的「安装版的 CLI」
- `AGENTS.md` 的「Web 与 API」
- `docs/android-shell-analysis.md` 第四节的例外说明
