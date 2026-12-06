# 库管理安全底座：目录名策略、创建目标与反向代理语义

- 日期：2026-12-06
- 模块：server
- 类型：功能
- 涉及模块：server、shared

## 背景

网页新建系列/季、上传、下载都还没做，但这些能力一旦落地就会往磁盘写文件。现有防护只覆盖「谁能调用」，不覆盖「调用后能碰哪些文件」：路径授权只校验"在根目录内"，没有限制"能在根目录下创建什么名字"；NAS 前置 nginx 时 `localOnly` 还会因为"所有请求都来自回环"整层失效。

本轮把三条地基先落下来：名称策略、创建目标解析、`trustProxy` / `allowedProxyHosts` 的运行时语义。它们不产生用户可见功能，但 P7/P8/P9 都依赖，且"等写完文件再改鉴权模型"代价更高。

## 目标与取舍

- **名称策略是一条纯函数**（`normalizeEntryName`）：NFKC → trim → 折叠空白 → 拒绝点开头/分隔符/非法字符/不可见字符/保留名 → 去结尾点空格 → 长度上限 80。调用方必须用返回值拼路径，不能再用原始输入。
- **创建目标只接受"父目录 + 目录名"**：`resolveCreateTarget(parent, name)` 不接收绝对路径；拼接后必须仍在父目录内；`lstat` 必须 `ENOENT`（含悬空符号链接）；`mkdir` 不递归（否则等于允许一次建多层结构）；创建后再用真实路径复核一次防 TOCTOU，失败回滚目录。
- **允许字符不采用严格白名单**：设计里的禁列表（`/ \ : * ? " < > |`、控制/零宽/RTL）已经覆盖安全与 Windows 兼容问题；再加一层"只允许中英文数字"会误杀 `【推しの子】`、`Re Zero`、`86 -不存在的战区-` 这类真实番剧名，得不偿失。
- **`trustProxy` 默认关闭**：开启后 `Host` 白名单额外接受代理域名，`isLocalRequest()` 恒为 false——代理把所有请求变成回环，保留"回环免鉴权"等于整层失效。拒绝文案单独区分，避免用户看到"只能在电脑上操作"却找不到原因。

## 涉及文件

| 文件                                                                                                       | 改动                                                             | 原因                          |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------- |
| `server/src/library/names.ts`                                                                              | 新增                                                             | 目录名策略（唯一校验入口）    |
| `server/src/library/paths.ts`                                                                              | 新增 `resolveCreateTarget()`                                     | 创建目录的唯一入口            |
| `shared/http-status.ts`                                                                                    | 新增 `Conflict = 409`                                            | 同名目录 / 上传重名的标准状态 |
| `config.yaml`、`shared/config.d.ts`、`docs/configuration.md`                                               | `trustProxy`、`allowedProxyHosts`                                | 配置三处同步                  |
| `server/src/security/local-host.ts`                                                                        | `isTrustProxyEnabled`、`allowedHostnames`、`isLocalRequest` 分叉 | 代理语义                      |
| `server/middlewares/{host-guard,local-only}.ts`                                                            | 接入代理白名单与拒绝文案                                         | 行为矩阵                      |
| `server/test/{library-names,library-create-target}.test.ts`、`test/server/{local-only,host-guard}.test.ts` | 新增/扩充                                                        | 覆盖策略与矩阵                |

## 实现要点

- `resolveCreateTarget()` 的授权判断通过参数注入，默认懒加载 `Common.isAllowedDirectory()`：避免 `paths.ts ↔ common.ts` 静态循环依赖，也让用例能用临时目录跑真实文件操作。
- `lstat` 的"已存在"分支抛 409；`mkdir` 竞态下的 `EEXIST` 同样转 409。
- `allowedHostnames()` = 本机名 ∪（`trustProxy` 开启时的代理域名）；代理域名小写、去尾点、忽略带端口的写法（配置约定不含端口）。
- `localOnly` 在 `trustProxy` 开启且无 admin 时返回"反向代理已开启"文案；只读设备仍提示去重新配对。
- 配对码签发继续走 `isLocalRequest()`：代理模式下远端拿不到配对码，配对要在 NAS 本机完成。

## 行为变化与兼容性

- 未开启 `trustProxy` 时行为完全不变；`allowedProxyHosts` 配了也不生效，避免"以为配了就放行"。
- `Status` 新增 `Conflict = 409`，只是枚举扩充，不影响现有错误映射。
- 上传/新建接口尚未实现，本轮不改变任何 HTTP 面。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run server/test/library-names.test.ts server/test/library-create-target.test.ts test/server/local-only.test.ts test/server/host-guard.test.ts`：7 + 5 + 14 + 12 例通过。
- 未验证：真实 nginx 反代（需要 NAS 环境）；windows 上 `mkdir` 与 `attrib` 的联合行为。
- 全量测试见提交说明。

## 关联文档

- `docs/modules/server/reverse-proxy.md`
- `docs/configuration.md`、`server/AGENTS.md`「访问控制」
