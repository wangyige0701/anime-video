# 前端：同步确认页的图片选择（第 2 步行内小图 + 弹窗挑选）

## 背景

设计 `02` 2.3 / 第三节要求确认页第 2 步能按节点（系列主节点、每一季）选封面：多选、排序、首图即封面，且「选中的外部图只在点开始同步时下载」。服务端的下载接口与 `apply.images` 已在 `a1d3b18` 落地，这一批做前端。

## 改动

### 1. 入口放在资料行里（按用户要求）

每个资料分组的第一行是「封面图片」行：行内直接铺 48×64 的小图（首图标「封面」），最后是虚线「添加 / 修改」格子，点它打开选择面板；右栏只写「已选 N 张 / 未选择」。

- 不做成组头右侧的按钮：图片属于这一组的内容（与标题、简介同级），挂在标题栏里既不显眼，也分不清改的是哪个节点。
- 图片行不参与「将替换 / 保持当前值」那套红绿状态——它不是 diff 出来的值。

### 2. 选择面板 `ImagePicker.vue`

- 两栏来源：`Bangumi`（该节点条目的 `large / common / medium / small`，`grid` 不提供）与 `已有`（`GET /series/:id/images`，含未被引用的文件）。
- 已选区是可拖动排序的缩略图列（`vue-draggable-plus`），顺序即最终 `images` 顺序，首张为封面；支持单张移除。
- 远程图**选中时不下载**，只记 `subjectId + size` 与预览地址。

### 3. 提交流程

- `submit()` 先调 `POST /series/:id/images/download`（入参由 `collectDownloadInput()` 跨节点去重条目与尺寸），再 `apply`。
- 引用按 `bgm-<subjectId>-<size>.<ext>` 前缀回填（`mapDownloadResults()`），`created` 与 `skipped` 都算成功。
- `applyImagePicks()` 与快照逐位比较，只有顺序真的变了才提交；「只换封面」时补出这一季的写入项（`buildApplyInput()` 会跳过空项）。
- **下载失败先不写库**：有未解析项时把原因写进 `imageFailures`（第 2 步的红底提示）并中止，对话框保持打开。`apply` 对不存在的引用整次拒绝，写一半比没写更难收拾。
- 汇总把图片按张数计入「将写入 N 项」。

### 4. 范围接线

`BangumiSyncScope` 增加 `seriesId` 与 `downloadImages()`：季级同步的封面同样落在系列目录的 `.img`，因此季入口也要把 seriesId / seriesPath 传进来（`SeasonBangumiSync.vue` 新增两个必填 props，季详情页传入 `hostSeries`）。

## 验证

- `pnpm --filter web type-check`、`node scripts/check-vue-tags.mjs`、`pnpm --filter web build` 通过；全量 **115 文件 1037 例**通过（新增 `test/web/bangumi-image-pick.test.ts` 12 例：摊平、入参去重、结果回填、只换封面时补项、未解析不写入）。
- 浏览器实测（Edge + playwright-core，CDP 拦截 `/data/*` 返回固定夹具，不连真实后端）：
    - 第 2 步两个分组各出现一行「封面图片 + 添加 + 未选择」，与其他行左对齐；
    - 弹窗两栏切换、远程 4 档缩略图、选 3 张后「已选 3 张」且首张带「封面」；
    - 确定后行内出现 3 张小图与「修改」，汇总为「将写入 11 项：… · 图片 3 张」；
    - 走到第 3 步点「应用」，实际请求体为 `series.images = [".img/bgm-400602-large.jpg", ".img/bgm-400602-common.png", ".img/c.png"]`（顺序即面板里的顺序）；
    - 故意让其中一档下载结果缺失时，`apply` 未发出、对话框停在失败提示——失败拦截生效。

## 未包含

图片上传（本地文件入 `.img`）依赖分片上传会话（路线图 P8），面板里不放入口。
