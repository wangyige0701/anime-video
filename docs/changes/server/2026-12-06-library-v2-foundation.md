# 库文件升级为 `.data/library.json`，实体 id 改为「库前缀 + 相对路径」

- 日期：2026-12-06
- 模块：server
- 类型：重构
- 涉及模块：server、shared（types）、根级脚本

## 背景

三类实体 id 是绝对路径的 MD5，片库换机器、换盘符或改挂载点后全部失效：收藏、历史、播放进度、合并关系、季归属一起失联。同时库文件散落在每个允许根目录的 `.video.json`，没有位置上的收敛，也没有「哪个库」的概念，导致两个根目录下的同名系列无法区分。

本轮按 `.workbuddy/design/08`、`09`、`11` 落地地基：

1. id 只由「哪个库 + 库内相对路径」决定；
2. 库文件固定到 `<库根>/.data/library.json`，形状为 `{ version: 2, idPrefix, series }`；
3. 运行时只有 v2，旧格式只由一次性迁移脚本转换（本轮先不写脚本）；
4. 配置里不出现绝对路径，`series.path` 改为派生值。

## 目标与取舍

- **不引入兼容层**：`LibraryRoot.load` 遇到根目录旧 `.video.json` 直接抛 `E_LIBRARY_NEEDS_MIGRATION`，服务在监听端口前退出。理由见设计 `09`：单人使用、迁移只做一次，运行时不该为旧格式维护第二套读写语义。
- **不做「未加载就回退绝对路径 md5」**：宁可抛错让问题在开发期暴露，也不能让一条未覆盖的代码路径悄悄写入错误 id。
- **图序键替代绝对路径**：`mergedImageOrder` 存 `"<idPrefix>/<相对路径>"`，`LibraryRoot` 负责编解码，业务层仍只看到绝对路径。这样换机器不失效，解码也不需要查系列、不需要异步。
- **`Data` 继续持有磁盘载荷**：保留现有的代理标脏与防抖写盘语义，只把「文件在哪、id 怎么算」收进 `LibraryRoot`；新增 `Data.discard()` 用于库文件被整体删除/重建后丢弃内存快照。

## 涉及文件

| 文件                                                                              | 改动    | 原因                                                                                             |
| --------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `server/data/library/{index,file,ids}.ts`                                         | 新增    | v2 门面、编解码、id 与图序键                                                                     |
| `server/src/library/paths.ts`                                                     | 新增    | `.data` 常量、路径段判定、读写拒绝、Windows 隐藏                                                 |
| `server/data/{series,season,episode}.ts`                                          | 改      | id 来源改为父级 `makeId()`；扫描跳过点目录/点文件；`Series.path` 改派生；`mergedImageOrder` 换键 |
| `server/data/{common,entity,data}.ts`                                             | 改      | 拒绝 `.data`；`field()` 支持 DTO-only 字段；`discard()`                                          |
| `server/cli/server.ts`                                                            | 改      | 端口监听前加载库、重设隐藏属性                                                                   |
| `server/cli/library.ts`、`server/cli.ts`                                          | 新增/改 | `library status                                                                                  | scope` 诊断命令 |
| `types/videos.d.ts`                                                               | 改      | 新增 `SeriesStoreStruct`（无 `path`）                                                            |
| `scripts/dev-library.ts`                                                          | 新增    | 临时库脚手架，开发/迁移演练不碰真实片库                                                          |
| `.gitignore`                                                                      | 改      | 忽略 `.data/`                                                                                    |
| `server/test/{library,library-paths}.test.ts`、`server/test/library/gate.test.ts` | 新增    | 形状、前缀、id、图序、加载门禁                                                                   |
| `server/test/video.test.ts`                                                       | 改      | 夹具改读 `.data/library.json`，id 断言按 v2 规则                                                 |

## 实现要点

- `LibraryRoot.loadAll(roots)` 是唯一批量入口：先收集各根已有前缀，再逐个 load；新库生成前缀时排除这些值；最后按前缀分组检测冲突（同一物理库被 Junction 配置两次会复用实例，不算冲突）。
- `Series` 构造函数在 `super()` 之前取 `LibraryRoot.get(root).makeId(seriesName)` 当缓存键；季/集分别用 `series.makeId()` / `season.makeId()`。缓存结构、`deleteCache()`、`getById()` 全部不动。
- `Series.readers` 里 `path` 用 `() => this.directory` 派生，`mergedImageOrder` 用库门面解码；写盘时 `prepareWrite()` 兜底删除 `series[].path`。
- 扫描跳过点开头项：`Series.getAllSeries()`、`Season.getAllSeasons()`、`Episode.getAllEpisodes()` 三处一起改，避免 `.data` 变成系列、`.img` 变成季。
- `Common.isAllowedDirectory()` 先按路径段拒绝 `.data`，`ImageController` 因此自然返回 404，不需要各自再写一份判断。

## 行为变化与兼容性

- **破坏性**：旧格式库无法被新版本启动（断言要求先迁移）。迁移脚本与真库执行在后续批次，本轮不碰真实片库。
- 库文件位置从 `<根>/.video.json` 变为 `<根>/.data/library.json`；根目录旧文件不再被读取。
- 所有实体 id 变化（前缀参与计算），前端本地历史/收藏会失联，需要后续重映射批次。
- `series.path` 不再落盘，DTO 仍返回绝对路径，前端 `getSeriesImageName()` 行为不变。
- `mergedImageOrder` 的存储值从绝对路径变为图序键；读取时仍解码成绝对路径。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run server/test/library.test.ts server/test/library/gate.test.ts server/test/library-paths.test.ts server/test/video.test.ts`：30 例通过。
- 手工：`scripts/dev-library.ts` 造临时库 → `cli dir add` → `cli library status`/`scope` 输出 v2、前缀、3 系列、无冲突。
- 未验证：Windows 隐藏属性在 Explorer 中的实际效果（`attrib` 调用未报错）；真实片库迁移（本轮不做，且禁止连真实库）。

## 关联文档

- `server/AGENTS.md`「磁盘布局与配置归属」「库文件、前缀与 ID」「路径授权」
- `docs/modules/server/library-file.md`
- `docs/configuration.md` 的 `server.dataFile` 说明
