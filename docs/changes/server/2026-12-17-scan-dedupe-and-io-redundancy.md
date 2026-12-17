# 数据读写与扫描重复操作收敛：去掉刷新/上传重复扫描与初始化重复文件检查

- 日期：2026-12-17
- 模块：server
- 类型：优化
- 涉及模块：server（数据层、上传/下载落位、新建、图片路由）

## 背景

上一轮系统 IO 核验确认「内存实体缓存 + `isIndexed` 快速路径 + 按根单库 JSON + 临时文件原子写」的架构无需推倒，但仍存在若干低风险、确实发生的重复操作。本轮按优先级逐项落地：

- 刷新 / 上传落位 / 换源 / 下载落位 / 新建季的重复扫描；
- `Series` / `Season` / `Episode` 初始化的三次串行文件检查；
- 库装载时对同一份库文件多读一次只为判断 `version`；
- `Data` 代理每次赋值都做深比较；
- 图片请求对同一文件两次 `stat`；
- 实体扫描清理时每季/每系列都遍历全局缓存。

**明确不做**：把自动集扫描改为进入详情页后再触发。首次列表后后台扫描不占请求路径，改为按需只是把成本推迟到进入详情页时集中释放，反而拉高详情页响应，属于额外成本。

## 核验

用临时数据探针（临时文件已清理）与代码路径核对确认问题存在：

| 项 | 修改前核验 | 修改后实测 |
| --- | --- | --- |
| 单系列刷新（2 季） | `Season.getAllSeasons` 2 次、`Episode.getAllEpisodes` 2 次、自动集扫描 4 次 | `Season.getAllSeasons` 1 次、`Episode.getAllEpisodes` 0 次、自动集扫描 2 次（每季 1 次） |
| 实体初始化 | `isFileExist`（`access`）+ `isDirectory`（`stat`）+ `isAllowedDirectory`（`realpath`）三次串行 | 一次 `fs.stat` 同时判存在与类型，与 `isAllowedDirectory` 并行 |
| 库装载读取 | `inspectLibrary` 读一次 → `load()` 为查 `version` 再读一次 → `Data.read()` 再读一次 | 正常 v2 库只读两次（诊断 + `Data.read()`）；仅缺 `version` 的历史文件重读补写 |
| 图片请求 | `checkDirectory()` 一次 `stat`，`getImage()` 再 `stat` 取 size | `checkDirectory()` 返回 `{ path, size }`，`getImage()` 直接使用 |
| 刷新后装配 | `updateSeries()` 内 `refreshConfig()` 的 `invalidate()` 会另起后台季扫描，后续再显式扫季/集；上传完成、换源、下载落位、新建季又会重复调用 `getAllSeasons` / `getAllEpisodes` | 统一只跑一轮扫描，后续直接读 `series.seasons` 与 `season.episodes` |
| 清理循环 | 每季遍历全局 `Episode.cache`（2310 条 × 209 季）、每系列遍历全局 `Season.cache` | 按父级 WeakMap 索引只遍历本季/本系列的 id |

## 修改

| 文件 | 改动 | 说明 |
| --- | --- | --- |
| `server/data/series.ts` | `updateSeries()` 改为 `refreshConfig()` + `refreshSeasons()`，对每个季等待 `season.episodes`；新增私有 `refreshSeasons()` 把重扫结果登记为 `seasonPromise`；`getEpisodeById()` 回退循环改用 `season.episodes`；`initialize()` 合并为一次 `fs.stat` 并并行授权检查。 | `refreshConfig()` 不再调用会另起后台扫描的 `invalidate()`；`season.episodes` 复用季重扫/构造已启动的那一轮集扫描，避免并发重复扫描。 |
| `server/data/season.ts` | 初始化校验改为一次 `fs.stat` + 并行 `isAllowedDirectory`；清理循环遍历 `cacheIdsBySeries`（构造时按系列登记的 WeakMap）。 | 去掉三次串行文件调用；避免每次扫描清理遍历全局 `Season.cache`。 |
| `server/data/episode.ts` | 初始化校验改为一次 `fs.stat` + 并行 `isAllowedDirectory`；清理循环遍历 `cacheIdsBySeason`（构造时按季登记的 WeakMap）。 | 同季回收只处理本季登记过的 id，不再每季遍历全局 `Episode.cache`。 |
| `server/data/library/index.ts` | `LibraryInspection` 增加 `hasVersion`，`inspectLibrary()` 的 v2 结果填入；`load()` 只在 `hasVersion === false` 时重读并补写。 | 正常 v2 库装载不再为判断 `version` 二次读整库文件。 |
| `server/data/data.ts` | Proxy `set` 先判断 `oldValue === value` 再调用 `isEqual()`。 | 原地改写后回写同一数组/对象不再递归深比较；行为与深比较结果一致。 |
| `server/controller/ImageController.ts` | `checkDirectory()` 返回 `{ path, size }`，`getImage()` 直接使用返回的路径与 size。 | 去掉图片请求对同一路径的第二次 `stat`，安全校验（路径段、授权、扩展名、普通文件）不变。 |
| `server/src/upload/complete.ts` | 上传落位在 `updateSeries()` 后直接读 `series.seasons` → `season.episodes`，不再调用 `getAllSeasons` / `getAllEpisodes`。 | 消除上传完成后对全部季/集的第二轮扫描。 |
| `server/src/upload/replace.ts` | `findEpisodeByPath()` 改读 `season.episodes`。 | 换源与下载换源不再重复枚举季目录。 |
| `server/src/library/create.ts` | `createSeason()` 在 `updateSeries()` 后复用 `owner.seasons`；复用已取的 `owner` 做后续写入。 | 新建季不再重复执行 `Season.getAllSeasons()` 并重建全部季的集关系。 |

同步文档：`server/AGENTS.md`、`docs/modules/server/library-file.md`、`docs/modules/server/upload.md`、`docs/modules/server/library-create.md`、`docs/modules/server/image-library.md`。

## 行为与安全影响

- 响应字段、状态码、DTO、库文件/配置格式、持久化时机均未改变。
- 初始化失败文案与判定顺序不变：不存在 → 不是目录/文件 → 不被允许访问；仅把校验并发执行并合并为一次 `stat`。
- 刷新/上传/换源/下载落位/新建季仍等待对应季的集扫描完成后再返回；显式 `Episode.getAllEpisodes()` 语义保持不变（仍立即执行、不受自动扫描限流）。
- 未新增或放宽任何 HTTP 入口与路径授权判断；图片路由仍先做 `assertUserReadablePath`、授权目录、扩展名与普通文件校验，只复用同一 `stat` 结果。
- 自动集扫描仍保留在构造/失效时启动（不改为详情页按需），避免把扫描成本转嫁到详情页请求。

## 验证

- 相关测试：`vitest run` 覆盖 video、library-create、library、library-paths、utils、downloads、replace-local、upload-slot、episode-slots、episode-number-range，共 10 文件 123 用例通过。
- 全量测试：`./node_modules/.bin/vitest run` 共 166 文件 1591 用例全部通过。
- 构建：`pnpm --filter server run build` 通过。
- 类型检查：`pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过；不带 `--skipLibCheck` 的 `tsconfig.json` 仍报 `node_modules` 内既有两处类型错误（`@types/express-serve-static-core`、`thread-stream`），与本次改动无关。
- `git diff --check -- server` 通过。
- 探针与临时日志已清理，工作区仅包含本次源码与文档改动。

## 关联文档

- `server/AGENTS.md`「Data JSON 持久化」「库文件、前缀与 ID」「路径授权」「Series 扫描与整理」「Season 与 Episode 扫描」「查找与刷新」
- `docs/modules/server/library-file.md`、`upload.md`、`library-create.md`、`image-library.md`
- 上一轮：`docs/changes/server/2026-12-17-startup-and-first-scan-performance.md`
