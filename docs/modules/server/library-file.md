# 库文件与库前缀（v2）

- 状态：当前实现。旧格式（v1）只由一次性迁移脚本处理，运行时不读。
- 代码入口：`server/data/library/{index,file,ids}.ts`、`server/src/library/paths.ts`。
- 相关：`server/AGENTS.md`「库文件、前缀与 ID」、`docs/changes/server/2026-12-06-library-v2-foundation.md`。

## 磁盘位置

```text
允许根目录/
├── .data/                  # 库级内部数据（Windows 下隐藏）
│   ├── library.json        # 唯一运行时库文件：{ version: 2, idPrefix, series }
│   ├── .initialized        # 初始化标记：{ createdAt, version }
│   ├── backup/             # 迁移/危险操作前的备份（保留，不轮转清除）
│   ├── idmap.json          # 迁移产物：旧 id → 新 id
│   └── library.lock        # 迁移/CLI 期间的独占锁（含 pid + hostname）
└── .video.json             # 仅 v1 旧库；迁移后根目录不再有它
```

`.data` 名是固定常量，不做成配置：一旦可配就等于给「写哪里」开了一个口子，迁移脚本也会与新版本失配。

## 加载判定（唯一实现）

`LibraryRoot.load(root)` 只看文件位置与内容，不看 `settings.json`：

| 磁盘状态                                   | 行为                                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `.data/library.json` 合法                  | 加载（缺 `version` 时按 v2 处理并补写）                                                                     |
| `.data/library.json` 无前缀、`series` 为空 | 视为新库：生成前缀并补写                                                                                    |
| `.data/library.json` 无前缀、`series` 非空 | 拒绝（残缺文件，不猜前缀）                                                                                  |
| 只有根 `.video.json`（数组）               | 抛 `E_LIBRARY_NEEDS_MIGRATION`，提示迁移脚本；**不改任何文件**                                              |
| `.data` 与 `.video.json` 都不存在          | 新库：生成前缀，写库文件与 `.initialized`                                                                   |
| `.data` 为空（允许 `desktop.ini`）         | 新库（同上）                                                                                                |
| `.data` 有 `.initialized` 但缺库文件       | 损坏/误删：拒绝加载，提示从 `backup/` 恢复                                                                  |
| `.data` 含无法识别的文件                   | 视为用户自己的目录：拒绝，要求改名，绝不覆盖                                                                |
| 两代库文件并存                             | 冲突：拒绝，要求用户确认保留哪份                                                                            |
| 根 `.video.json` 是对象（v2 形状）         | 旧开发遗留：拒绝，迁移脚本不接管                                                                            |
| `version` 高于支持值                       | 拒绝，提示升级程序                                                                                          |
| JSON 解析失败 / 形状不合法                 | 拒绝并保留原文件，**不用空库覆盖**                                                                          |
| 系列 / 季 / 集存在重复 id                  | 拒绝（`重复的 x id`）：重复 id 会让 `Series.cache` 互相覆盖，运行时表现为「某个系列变成另一个系列」且不报错 |

根目录不存在时 `load` 抛 `missing`；`loadAll` 会跳过（配置里的已删除根目录不算错误，与扫描一致）。

`loadAll` 先对每个根做一次 `inspectLibrary()` 收集库前缀并判断 `missing`，再把这份结果传给 `LibraryRoot.load(root, knownPrefixes, inspection)` 复用；两轮之间不写盘，省去对大库文件的重复读取与逐条 id 校验。`inspectLibrary()` 的 v2 结果带 `hasVersion`：`load()` 只在缺 `version` 的罕见旧文件上重读并补写，正常库不再在装载前为查 `version` 二次读盘（装载本身仍由 `Data.read()` 读一次）。

**加载只在两个时机发生**：服务启动与 `dir add|set|del`。扫描路径**不补 `loadAll`**，但也不能对未加载的根抛错：配置里可能存在「目录还在、库没加载」的根（盘符离线、旧格式库登记后等待迁移），`GET /data/series` 直接 500 会让整个片库不可用。扫描用 `LibraryRoot.isLoaded()` 跳过这类根，并把它们记入 `unavailableRoots`。

**有不可用根时跳过合并关系规范化**：`normalizeMergeRelations()` 只能看到本次扫到的系列，把「没扫到」当成「已删除」会清掉指向离线库的 `mergedIds` / `hostSeasonId` 并立即落盘，盘符恢复后合并关系已经丢失。悬空值由读取层兜底（`decodeImageOrder` 跳过未知前缀、`normalizeHostSeasonId` 回落空串）。

## ID 规则

```text
id = md5(idPrefix + "/" + 库内相对路径)
系列 = <系列目录名>
季   = <系列目录名>/<季目录名>
集   = <系列目录名>/<季目录名>/<文件名含扩展名>
```

- 相对路径：各段 `trim()`、POSIX `/` 拼接、整体 `NFC`，不做大小写折叠。
- 前缀 12 位小写 hex（48 bit），跨库唯一，写在库文件里并随片库搬走。
- `LibraryRoot.makeId()` 是唯一计算入口；`LibraryRoot.get()` 在未加载时直接抛错，不回退成「绝对路径 md5」。

库根换位置、换盘符不影响 id；系列/季目录改名（相对路径变了）与视频文件改名会换 id，与改造前一致，本轮不解决。

## 图序键

`mergedImageOrder` 存 `"<idPrefix>/<系列目录名>/<图片引用名>"`，例如 `9f3c1a7b0d42/某动画/.img/cover.jpg`。

- 解码：`LibraryRoot.decodeImageOrder(keys)` 用前缀找到库根，`path.join(库根, 相对路径)`；找不到库的键跳过。
- 编码：`encodeImageOrder(absolute)` 按已加载的库反查归属；不属于任何库的路径跳过（成员库被移除后的残留）。
- 业务层（`readers.mergedImageOrder`、DTO、控制器）始终只看到绝对路径，不出现字符串拼接。

## 跨库前缀冲突

整库复制后再把副本加为根目录，会出现两个同前缀的库。`loadAll` 检测到重复时抛出冲突，**两个库都不参与索引**（不猜哪个是正本），`pnpm server cli library status` 会列出冲突路径与前缀。

修复：`pnpm server cli library reset-prefix --root <副本路径>`（默认 dry-run，写入加 `--apply --yes`，并且要求服务已停止）—— 备份 → 生成新前缀 → 重算该库全部 id（系列 / 季 / 集，以及指向季的 `hostSeasonId`、`mainSeasonId`）→ 重写图序键前缀 → 丢弃指向库外的 `mergedIds` / `mergedSeasonOrder` / `hostSeasonId` / `mainSeasonId` 与其它库前缀的图序键 → 产出 `idmap.json`。

**凡是指向某实体 id 的字段，新增时都必须登记到 `resetPrefixContent()`**：它只做纯数据变换，漏一个字段不会报错，只会在副本里留下解析不出来的旧 id（读取层静默回落，用户看到的是「选择丢了」）。

新前缀会避开**全部已配置根目录**的前缀，而不只是当前这个库。纯数据变换在 `server/src/library/reset-prefix.ts`（`resetPrefixContent()`，有单测），CLI 只负责备份、停机检测与写盘。

## id 映射（迁移后前端重映射）

迁移脚本在每个库的 `.data/idmap.json` 写 `{ generatedAt, prefix, series, seasons, episodes }`（只含哈希）。

- `GET /data/library/id-map` 合并全部已迁移库的映射，返回 `{ generatedAt, series, seasons, episodes }`；没有映射文件时 404。
- 这是 `.data` 对 HTTP 的**唯一读例外**：不含路径与文件名，只读设备拿到也无害。
- 前端 `web/src/utils/idMigration.ts` 启动时读一次；`settings` 表记录 `idMapAppliedAt`，不比它新就跳过。
- 重映射必须**主键与业务列一起改**（`series_state` / `season_state` / `episode_state` / `collect_state` / `history_state`），只改列会留下旧主键，下次写入生成重复行。
- 失败不阻断使用：只影响旧历史能否点开。

## 真实库审计与性能（2026-12-07）

真库迁移后对 5 个根做了一次只读审计，结论如下。

**规模**（紧凑 JSON，单文件整写）：

| 根      | 前缀         | 系列 | 季  | 集   | 图片引用 | 文件   |
| ------- | ------------ | ---- | --- | ---- | -------- | ------ |
| E:\动画 | 6819e65e4b12 | 14   | 17  | 207  | 16       | 64 KB  |
| G:\番剧 | 32f81cc1cec9 | 28   | 71  | 712  | 28       | 132 KB |
| H:\番剧 | a9f9a6e951d5 | 27   | 57  | 644  | 27       | 132 KB |
| I:\番剧 | 90c4a61a970d | 31   | 52  | 599  | 33       | 129 KB |
| F:\动画 | 0ff301a18c3e | 8    | 12  | 136  | 8        | 39 KB  |
| 合计    | —            | 108  | 209 | 2298 | 112      | 496 KB |

**完整性**：

- 系列与季的 `description / date / types / status` 全部存在（迁移时按设计补默认值）；
- 季的 `subjectIds` 全为空、`asEntry` 全为 `false`、`hostSeasonId` 全为空串——旧数据本来就没有绑定关系，**不是迁移丢失**；
- 集的 `sourceId` 全为空串、`kind` 分布 main/special 合理（来源未知是旧数据的真实状态）；
- 系列级不存在 `subjectIds/asEntry/hostSeasonId`（设计 `01` 2.1：绑定只落在季）；
- 无重复 id、无绝对路径、无反斜杠路径；图片引用全部是 `.img/<文件名>`（POSIX 分隔符）。

**语义**：季 `title` 全部非空，其中 53 季等于目录名。旧库 `.video.json` 里本来就是这样（不是迁移脚本补的），读取层对空串才有回落；因此运行结果一致，只是库文件里多存了一份目录名。规范化为空串可以让目录改名后标题跟随，但**会改真实库**，本轮未动，列入可选优化。

**性能判断**：

- 读：`LibraryRoot` 启动时把整个库解析进内存，之后字段读取全部走内存与 `Entity.field()` 缓存，列表接口不发磁盘 IO；
- 写：`Data` 防抖 500ms + 临时文件 rename，同一库的连续修改合并成一次整文件写；496 KB 单次写远低于感知阈值，设计目标规模（300 系列 ≈ 1.5 MB）也仍在几十毫秒量级；
- 不引入分片文件：`01` L286 已论证「跨文件事务与保存顺序的复杂度」大于收益，当前规模不必重新评估；
- 退出：`LibraryRoot.flushAll()` 在关闭流程里等待挂起写入，避免「改完立刻关服务」丢掉防抖窗口内的修改；写盘失败会向 stderr 告警，不再静默；
- 后台写（扫描时的合并关系规范化、图序清理）没有请求等待者，失败只告警不重试，下一次显式 `save()` 会重试。

## 诊断命令

```text
pnpm server cli library status [--json]                  # 版本、前缀、系列数、冲突
pnpm server cli library scope [--json] [--verify]        # 白名单 vs 磁盘：配置系列/磁盘系列/仅一侧存在
```

两者都是只读：不加载库、不触发扫描、不写文件。`--verify` 要求全部 v2 且前缀不重复，否则抛出错误并列出问题根目录。

## 开发隔离

默认 dev 态的目录白名单指向 `server/`，如果那里配了真实片库，扫描就会写真实库文件。所有联调、迁移演练必须按下面起：

```bash
pnpm --filter server exec tsx ../scripts/dev-library.ts --root <仓库内或临时目录>
export ANIME_VIDEO_DATA_DIR=<临时数据目录>
pnpm server cli dir add <临时库>
pnpm server
```

`scripts/dev-library.ts` 支持 `--legacy`（造 v1 夹具）与 `--merge-with <另一 root>`（跨库合并），`--reset` 只删带 `.dev-library` 标记的目录。
