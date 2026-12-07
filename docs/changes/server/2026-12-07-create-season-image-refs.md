# 新建季复用已有图片（`imageRefs`）

## 背景

设计 `03` 的确认页要求「已有图片仅在新建季时出现（从该系列的 `.img` 中选择，可多选，用于复用同一张图）」。但创建接口当时只有 `imageSizes`（下载条目封面），没有引用入参，功能一直挂着。

## 改动

### 1. 接口

`POST /data/library/season`（以及系列创建里的 `season`）新增可选 `imageRefs: string[]`：

- 最多 20 条；字符串长度 1–200。
- 必须是 `.img/` 直接子文件（`isImageReference()`），且文件真实存在。
- **整批 400，不静默丢项**：用户在图集里排好的顺序，少一张却创建成功比直接报错更难发现。

### 2. 顺序与失败语义

- 图集顺序：**下载的条目封面在前**（首图即季封面，符合「新建季先要一张封面」的直觉），`imageRefs` 按数组顺序追加，两边都去重。
- 下载失败只 `warnings.push`，**复用的已有图片照常写入**——原来 `downloadSubjectImages` 抛错时直接 `return`，会把复用图片一起吞掉，这是本次顺带修掉的。
- 校验在建目录**之前**执行，引用不合法时不会留下一个空季目录。

### 3. 前端

抽屉确认页（仅新建季）新增「复用这个系列已有的图片」：`GET /series/:id/images` 拉清单，缩略图网格，点选/取消，角标显示选中序号（序号即追加顺序）。`SeriesImageFile.name` 本身就是 `.img/x.jpg` 完整引用，不再二次拼前缀（第一版拼成了 `.img/.img/x.jpg`，缩略图与提交引用一起错，截图时发现）。

## 行为变化

- 新建季可以在不下载任何条目的情况下，直接复用系列里已有的图（例如把系列封面复制到新季）。
- 新建系列的入参形状不变；首季没有 `.img` 文件可复用，传引用会 400。

## 验证

- `pnpm exec tsc -p server/tsconfig.build.json --noEmit --skipLibCheck` 通过。
- `pnpm exec vitest run server/test/library-create.test.ts`：15 例通过（新增 3 例：顺序写入、引用缺失 400 且不建目录、文件名不算引用）。
- `pnpm --filter web type-check`、`pnpm --filter web build`、`check-vue-tags.mjs` 通过。
- Edge 截图：详情页「添加季」→ 选条目 → 确认页底部显示已有图片缩略图与文件名，未点「创建」。
