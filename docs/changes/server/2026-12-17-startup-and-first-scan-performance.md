# 启动服务耗时与首次系列列表 10 秒：定位重复检查并优化

- 日期：2026-12-17
- 模块：server
- 类型：优化
- 涉及模块：server（CLI 启动、证书模块、数据层）

## 背景

用户反馈两处耗时明显变长：

1. 桌面端「启动服务」相比此前项目耗时拉长；
2. 网页首次请求总系列接口 `GET /data/series` 可达 10 秒。

先看真实安装目录日志再决定是否修：`D:/动画管理服务/logs/desktop.log` 共 4495 行，按 CLI 调用起止配对约 951 次。`start` 中位约 975ms、p90 1954ms、最大 3422ms；`status --json` 中位 183ms、`dir list --json` 中位 205ms、`config --json` 中位 332ms；12/3–12/17 的 `start` 多在 1.0–3.2s，而 9/28–11/27 多在 0.66–0.78s。真实 HTTP 访问日志里首次 `/data/series` 有 13717ms、13249ms、10892ms 的记录（均发生在服务刚启动后的首次请求，之后同路由 6–17ms）。

随后用隔离数据目录与真实发布产物复现，定位耗时构成；所有改动只消除重复磁盘/子进程工作，不改接口、DTO 与持久化语义。

## 原因与核验

### 桌面端启动服务

| 来源                                                                                                                                | 核验结果                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 每次 `start` 都跑 `ensureDesktopCertificates()` → `readCertificateStatus()`                                                         | 读四份证书文件、解析 x509、`getLocalHosts()`，并对 CA 指纹执行 `certutil -store -user Root` 子进程查信任；`ready` 时再用两次 `icacls` 收紧两个私钥（串行）。            |
| `server/cli/server.ts` 启动时逐根 `markHidden`                                                                                      | 5 个根各起一次 `attrib +h` 子进程并串行等待，实测合计约 170ms（单次 31–44ms）。                                                                                         |
| `Common.ensureDataDirectory()`                                                                                                      | 目录权限检查与 `Data.read()` 都会调用 `getDirectories()`，每次无谓执行 `fs.mkdir(recursive)`；插桩统计启动期间 `fs.mkdir` 达 1317 次（绝大多数来自重复的 `ensureDataDirectory`）。 |
| `LibraryRoot.loadAll()` → `LibraryRoot.load()`                                                                                      | 每个根连续 `inspectLibrary()` 两次（第二轮只为跳过 `missing`），每次都要 `tryReadJson` + `decodeLibrary` 校验整库；5 根库文件约 78.6 万字节，重复读大文件。            |
| 架构固定成本（未改）                                                                                                                | 桌面端每次刷新会并行起 `status --json` 与 `dir list --json`，另有 `config --json`、`cert status --json`；开发态每个 CLI 经 `tsx` 冷启动约 0.7–0.8s，发布态同级 `node.exe` + `cli.js` 单次约 300ms。这部分不在本次修改范围。 |

### 首次 `/data/series` 达到 10 秒

| 来源                                                                                                                     | 核验结果                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Series.getAllSeries()` 首次全量扫描 + 构造期急切级联扫描                                                                | `Series` 构造急切启动 `Season.getAllSeasons`，`Season` 构造急切启动 `Episode.getAllEpisodes`，逐季 `readdir`、逐集 `new Episode` + 3 次 fs 检查（`isFileExist` / `isDirectory` / `isAllowedDirectory` 内的 `realpath`）。本机 5 根 / 108 系列 / 209 季 / 2310 集，插桩单次冷扫描 `stat` 1422 次、`access` 1497 次、`realpath` 1400 次。HDD 与多块盘混合时随机 IO 排队叠加，冷启动后首访可从数秒放大到 10 秒以上。 |
| 并发首次请求各自重扫全盘                                                                                                 | 扫描未完成时 `isIndexed` 仍为 false，也没有 in-flight Promise 复用；真实日志同一秒出现 4 条 `/data/series`（5709/4052/2383/718ms），每条都重新遍历全部根。                                                                                                                                        |
| `Season.getAllSeasons()` 无条件 `season.invalidate()`                                                                     | 新建季的构造函数已启动集扫描，`getAllSeasons` 初始化完再 `invalidate()` 会把 `episodePromise` 重置成第二次全量集扫描（readdir 与逐集检查翻倍）；插桩集扫描调用 396 次而季只有 209 个。                                                                                                              |
| 自动集扫描无并发上限                                                                                                     | 数百个季同时把目录枚举与逐集检查压进 libuv 默认 4 线程池，后续季/集自身初始化与首次请求排长队；插桩 `Episode.getAllEpisodes` 峰值并发 396。                                                                                                                                                           |
| `Common.getDirectories()` 反复 `ensureDataDirectory()`                                                                   | 与启动路径相同的重复 `mkdir` 调用（加载阶段 1308 次），现在按进程内 Promise 复用后只执行 1 次。                                                                                                                                                                                                      |

## 修改

| 文件                               | 改动                                                                                                                                                                                                                                                                                         | 原因                                                                                                 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `server/data/series.ts`            | 抽出 `scanAll()`；`getAllSeries()` 增加静态 `scanning` in-flight Promise：普通读取共享在途扫描并返回数组副本；`forceRefresh` 等在途扫描结束后自行重扫；`finally` 中仅清理自己登记的任务。                                                                                                    | 并发首次请求只扫一次；不误把旧于刷新的结果交给强制刷新；调用方修改结果不影响其它等待者。             |
| `server/data/season.ts`            | `getAllSeasons()` 只在 `Season.cache.has(id)` 命中已缓存实例时才 `invalidate()`；构造、`get episodes`、`invalidate()` 的自动集扫描改调 `Episode.queueAutomaticScan()`。                                                                                                                    | 新实例构造时已按同一时机启动集扫描，避免无意义的二次全量集扫描；自动扫描走统一限流入口。             |
| `server/data/episode.ts`           | 新增模块级 4 路并发闸门 `withEpisodeScanSlot()` 与 `queueAutomaticScan()`；原 `getAllEpisodes()` 扫描体移入私有 `scanEpisodes()`，显式 `getAllEpisodes()` 仍立即执行、不限流。                                                                                                            | 限制构造/失效触发的后台自动扫描对 libuv 线程池的冲击；刷新、上传落位与测试显式调用保持原有语义。     |
| `server/data/common.ts`            | `ensureDataDirectory()` 按解析后的数据目录缓存首次 `mkdir` Promise（失败不缓存，后续可重试）。                                                                                                                                                                                              | `getDirectories()` 被权限检查与 `Data.read()` 高频调用，目录只需确保存在一次。                       |
| `server/data/library/index.ts`     | `LibraryRoot.load()` 增加可选 `knownInspection` 参数；`loadAll()` 第一轮 `inspectLibrary()` 结果按根保存并传给第二轮加载，第二轮不再重读/重校验。                                                                                                                                            | 第一轮预检与第二轮加载之间没有写盘，结果等价；消除大库文件的重复读取。                              |
| `server/cli/server.ts`             | 启动时 `markHidden(dataDirOf(directory))` 改为 `Promise.all` 并行。                                                                                                                                                                                                                         | 各根互不依赖，`markHidden` 失败只返回 false 不抛错；并行省去串行 `attrib` 子进程等待。               |
| `server/src/cert/index.ts`         | `readCertificateStatus(options: { skipTrustCheck?: boolean } = {})`，为 true 时跳过 `certutil -store -user Root`；`restrictCertificateKeys()` 两个私钥的 `restrictFileToOwner` 改为并行。                                                                                                   | 启动补证书前只需判断四文件齐全可解析，`trusted` 仅用于展示；两个私钥文件独立，可并行收紧。           |
| `server/cli/ensure-certificates.ts` | 启动调用改为 `readCertificateStatus({ skipTrustCheck: true })`。                                                                                                                                                                                                                           | 与上条配套；`ready` 语义不变，`cert status`、`createCertificates()` 等其它调用仍走默认完整检查。     |

## 行为变化与兼容性

- 响应字段、状态码、DTO 形态、库文件/配置格式均未改变；`forceRefresh` 仍保证看到最新磁盘，刷新与上传落位调用的显式扫描不受并发限制。
- 多个并发首次 `/data/series` 共享同一轮扫描结果；每个调用方拿到独立数组副本。
- 自动集扫描全局最多 4 个并发；大库冷启动期间，集关系在后台完成的对账可能比原先更晚收尾，但列表请求本身不等待集关系，显式刷新/读取完整季详情仍等待其所需扫描结果。
- 启动证书就绪判断仍要求四个文件存在且可解析（与原有 `ready` 口径一致）；自动补签时不查询系统信任存储，用户主动执行 `cert status` / `cert create` 等命令时仍照常查询。
- 自动集扫描闸门只在进程内生效，不持久化、不跨进程协调。

## 实测对比

本机单次样本，合成库 5 根 / 108 系列 / 209 季 / 2310 集，隔离数据目录，发布产物 `dist/runtime/node.exe dist/server/cli.js`（开发态插桩另行标注）：

| 指标                                          | 改前                | 改后                |
| --------------------------------------------- | ------------------- | ------------------- |
| 桌面环境变量下 `start`（发布版）              | 1563 / 1708ms       | 1318 / 1326 / 1373ms |
| 不带桌面环境变量 `start`（发布版）            | —                   | 1241–1375ms         |
| `start cold` → 首次 `/data/series`            | 3051ms              | 2702ms              |
| `start warm` → 首次 `/data/series`            | 295ms               | 98–102ms            |
| 4 个并发首次 `/data/series`                   | 324–328ms           | 110–112ms           |
| 首次 `Series.getAllSeries`（tsx 插桩）        | 248–256ms           | 82–87ms             |
| 首次 `Season.getAllSeasons`（tsx 插桩）       | 约 4625ms           | 约 1840–1993ms      |
| 启动阶段 `LibraryRoot.loadAll`（tsx 插桩）    | 39ms                | 21–22ms             |
| 启动/扫描期间 `fs.mkdir` 调用数（插桩）       | 约 1308–1317 次     | 1 次                |

`status --json`、`config --json`、`dir list --json`、`cert status --json` 单次发布版 CLI 调用仍在 300–430ms 量级，变化主要来自单条 CLI 内部不再重复做完整证书检查与无谓磁盘工作；开发态 `tsx` 每次 CLI 冷启动的 0.7–0.8s 仍是当前桌面端刷新耗时的主要部分，未在本次改动内。

## 可继续优化空间（本次未做）

- 开发态每个 CLI 命令经 `tsx` 冷启动的成本属于启动方式，若要彻底降低需调整桌面端与 CLI 的常驻/复用方式，超出本次数据层优化范围。
- 每个实体 `initialize()` 仍执行 `isFileExist`、`isDirectory`、`isAllowedDirectory`（内部逐路径 `fs.realpath`）；可在保证目录配置变更即时失效的前提下对已解析真实路径做短期缓存，但涉及授权边界，本次未动。
- 桌面端一次刷新仍起多个独立 CLI 进程（`status` 与 `dir list` 等），可考虑合并为单次查询命令，会改动现有 CLI 契约。

## 验证

- `pnpm exec vitest run server/test/video.test.ts server/test/library-create.test.ts server/test/library.test.ts test/server/ensure-certificates.test.ts test/server/cert.test.ts test/server/private-file.test.ts test/server/concurrency.test.ts`：7 个文件 98 个用例通过。
- 全量：`pnpm exec vitest run server/test test/server`：88 个文件 876 个用例通过。
- `git diff --check -- server` 通过。
- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 说明：未加 `--skipLibCheck` 的 `tsc -p server/tsconfig.json --noEmit` 仍报 `node_modules` 内既有的两处类型错误（`@types/express-serve-static-core` 的 `ReqBody` 与 `thread-stream` 的 `TransferListItem`），与本轮改动无关；`pnpm --filter server run build` 构建通过。
- 探针与临时数据已清理，未提交到仓库。

## 关联文档

- `server/AGENTS.md`（数据层扫描、证书与启动约束）
- `docs/modules/server/library-file.md`（库加载与内存读取）
