# 图片收敛到 `.img/`，扫描不再自动登记，统一图序回写季子序

- 日期：2026-12-06
- 模块：server
- 类型：重构
- 涉及模块：server、web、shared（types）

## 背景

图片原先散在系列根目录，扫描会把所有允许扩展名的文件登记进 `Series.images`。这带来两个问题：

1. 季图与系列图混在一起，轮播只能靠去重掩盖；
2. 「未引用」这个状态不存在，清理脚本的保留集合永远包含全部文件，等于永远删不掉东西。

同时，详情页要展示「系列图 + 各季图 + 合并成员图」的最终顺序，各自 `sort` 无法表达跨实体位置。

## 目标与取舍

- **图片统一进 `<系列>/.img/`**，配置只存引用名 `.img/x.jpg`。`.img` 是点目录，扫描天然跳过。
- **扫描只清失效、不新增**：一旦自动登记，未引用状态就消失；绑定必须显式（下载/上传/图集接口写入）。
- **季图集覆盖语义**：任何不存在或不在本系列 `.img` 内的引用整次 400，不静默丢项——面板里排好的顺序不能莫名少图。
- **统一图序一次写三处**：主系列 `mergedImageOrder`（图序键）、各系列图集子序、**各季图集子序**。漏第三步就会「离开详情页顺序回弹」。
- **不做旧引用容忍**：只认 `.img/` 前缀。真实库的图片搬迁是一次性迁移脚本的职责（后续批次），运行时不留兜底分支。

## 涉及文件

| 文件                                                          | 改动                                                                                                                                    | 原因             |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `server/data/series.ts`                                       | 扫描改为 `resolveImageRefs`（清理 + 排序，不新增）；`filterImageRefs`；`getImageLibrary`；`updateImageOrder` 汇总系列与季；`imageRefOf` | 图片库核心       |
| `server/data/season.ts`                                       | `updateImages`（覆盖 + 整次校验）、`writeImageOrder`、`imageEntries`                                                                    | 季图集           |
| `server/controller/SeriesController.ts`                       | `GET /images`、`PUT /images/order`；`/merge/images` 保留别名                                                                            | 接口             |
| `server/controller/SeasonController.ts`                       | `PUT /season/:seasonId/images`                                                                                                          | 接口             |
| `server/src/schema/images.ts`                                 | 新增                                                                                                                                    | 参数校验         |
| `types/videos.d.ts`                                           | `SeriesImageFile`；注释改为引用/图序键语义                                                                                              | 契约             |
| `web/src/api/{series,season}.ts`、`web/src/data/season.ts`    | 新增图片接口与季图集更新                                                                                                                | 前端数据层       |
| `scripts/dev-library.ts`                                      | 占位图写进 `.img` 并显式登记引用                                                                                                        | 夹具与运行时一致 |
| `server/test/video.test.ts`、`test/web/series-values.test.ts` | 图片断言改 `.img`；新增季图集/统一图序/未自动登记用例                                                                                   | 覆盖破坏性变更   |

## 实现要点

- `resolveImageRefs()` 从配置的 `{ path, sort }[]` 里按引用去重、校验存在性与扩展名、按 sort 排序；**不写盘**，扫描不会产生意外变更。
- `addImages()` 的 `maxSort` 从 `Math.max(1, ...)` 改为 `Math.max(0, ...)`：空图集时第一张应得 sort 1，而不是 2。
- `updateImageOrder()` 先构池（系列 + 季），`entityCount > 1` 才写 `mergedImageOrder`；回写系列用 `imageRefOf()`，回写季用 `writeImageOrder()`。
- `getImageLibrary()` 用 `fs.readdir` + `stat` 枚举，跳过点文件与非图片扩展名；引用情况来自系列配置与各季 `imageEntries()`。
- 前端 `getSeriesImageName()` 已按“系列目录内相对路径”实现，天然返回 `.img/x.jpg`，补一条用例锁住。

## 行为变化与兼容性

- **破坏性**：系列根目录下的图片不再被登记；已有引用若不是 `.img/` 开头，读取时会被判失效（文件仍在，引用消失）。真实库需在首次启动新版前执行图片迁移（后续批次的 `migrate-library.ts --stage images`）。
- `PUT /series/:id/images/:operation` 的入参由「文件名」变为「`.img/` 引用名」；落库不再 `path.basename()`。
- `PUT /series/:id/merge/images` 语义已并入统一图序，保留路由兼容旧前端。
- 季图集为空数组时表示解绑（与系列图集「全无效保持原配置」不同）。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck`、`pnpm --filter web type-check` 通过。
- `pnpm exec vitest run server/test/video.test.ts test/web/series-values.test.ts`：图片新增/幂等/删除/重排、`.img` 不成为季、未引用文件不自动登记、季图集非法引用拒绝、统一图序三类回写均通过。
- `pnpm exec vitest run`：901 例通过。
- 未验证：真实图片文件搬迁（迁移脚本未实现）、选择器界面（后续批次）。

## 关联文档

- `server/AGENTS.md`「Series 扫描与整理」「合并组的跨系列排序」「数据接口边界」
- `docs/modules/server/image-library.md`
