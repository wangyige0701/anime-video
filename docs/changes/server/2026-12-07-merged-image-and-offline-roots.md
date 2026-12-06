# 合并图序与离线根：两处数据丢失、一处 500

## 背景

迁移后在真实库上做全量推断，重点检查 v2 新链路（库加载、合并关系、统一图序、季图集）。发现三处只在特定组合下触发的问题：两处会**静默丢数据**，一处会让整个片库接口 500。

## 1. 统一图序把「系列与季共用一张图」的季引用清空

`updateImageOrder()` 构池后调用 `applyExplicitOrder()`，后者按绝对路径去重；写回子序时又从**去重后的**结果按 `owner` 过滤。同一张图既被系列引用、又被季引用时，池里只保留先出现的系列 owner，季那一侧过滤不到任何项，被写成 `images: []` → 季封面永久丢失。

修复：写回阶段改为「按最终名次 + 该实体自己的引用集合」排序（`rank` 表；未进入最终顺序的按原相对顺序排末尾），保留每个实体的完整引用集合。跨实体共用文件、同一实体重复引用都不会再被清掉。

## 2. 脱离合并只清成员的系列图，季图键残留

`pruneMergeOrder()` 只收集成员的 `series.images`，成员季图仍留在主系列 `mergedImageOrder` 里。脱离后主系列 DTO 仍能解出这些图（详情页靠池子过滤挡住，但 DTO 是脏数据），成员重新合并时还会带旧位置复活。

修复：清理集合补上成员所有季的 `images`。

## 3. 配置里有「拿不到」的根：列表 500 / 跨库合并被清空

`getAllSeries()` 原来对每个配置根直接 `LibraryRoot.get()`：目录还在但库没加载（盘符离线后重启、旧格式库登记后等待迁移、运行中新增的根）会抛出普通 Error，`GET /data/series` 500，整个片库不可用。

更严重的是规范化：只要有根没扫到，`normalizeMergeRelations()` 会把它的系列当成「已删除」，把其他库指向它的 `mergedIds` / `hostSeasonId` 清掉并立即落盘。真实库存在跨库合并（G ↔ E、H ↔ E、I ↔ E），盘符一次离线就会永久丢失合并关系。

修复：

- `LibraryRoot.isLoaded()`：扫描时跳过未加载的根，不再抛错；
- 记录 `unavailableRoots`（未加载或目录不存在），**只要非空就跳过合并关系规范化**；
- 悬空值继续由读取层兜底（`decodeImageOrder` 跳过未知前缀、`normalizeHostSeasonId` 回落空串）。

## 改动文件

- `server/data/series.ts`：`updateImageOrder()` 子序排序、`pruneMergeOrder()` 补季图、`getAllSeries()` 跳过不可用根并条件化规范化。
- `server/data/library/index.ts`：新增 `LibraryRoot.isLoaded()`。
- `server/test/video.test.ts`：三个回归用例——共用图片排序后季图仍在；脱离合并后主系列图序不含成员季图；配置根不可用时扫描不抛错且跨库 `mergedIds` 不被清掉（构造第二库 + `LibraryRoot.reset()` 模拟未加载）。
- `server/AGENTS.md`、`docs/modules/server/{library-file,image-library}.md`：写明不可用根与统一图序子序的约束。

## 验证

- `pnpm exec vitest run`：106 文件 / 953 例通过（新增 3 例）。
- `tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- 真库复现：把同一张 `.img` 同时设为系列封面与季封面 → `PUT /images/order` → 季 `images` 仍为该图；清理后恢复原状（`mergedImageOrder` 也已回填）。

## 未改的已知语义（评估后保留）

- 系列 `PUT /images/set` 仍是「全无效时保持原配置」、不改 `mergedImageOrder`：历史接口语义，新界面统一走 `/images/order`。
- 季摘要 `cover` 未做「回落系列首图 / 同系列任一有图季」：按设计 `06` 由数据层收敛，属于首页按季批次，与本次缺陷无关。
- 合并成员离线时用户主动拖拽图序，仍会按可见池重写（离线成员的键不保留）：这是显式操作，与「扫描自动清空」不同，按「所见即所得」处理。
