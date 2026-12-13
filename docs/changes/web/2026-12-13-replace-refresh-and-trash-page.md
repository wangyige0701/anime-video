# 换源后刷新本系列 + 设置页「回收站」

## 一、换源后数据不刷新：缓存命中了换源前的对象

`Series.getSeriesDetail()` 命中缓存时**直接返回已有对象**（只补季）：

```ts
let series = this.cache.get(seriesId);
if (!series) {
	/* 才发请求 */
}
return series;
```

换源会改集 id（`episode.id` 由文件名派生），但系列详情页的 `handleReplaced` 用的正是 `getSeriesDetail(seriesId)`——缓存命中就拿到换源前那份，季/集 id 全是旧的，页面上看不出任何变化。季详情页的问题更直接：它只 `getSeasonById()` 重取本季，系列自身的缓存完全没动。

改法：

- 系列详情页：`useVideoStore().getSeriesDetail()` → `refreshSeries()`（清系列/季/集缓存 → 重新拉 → 再读详情）。
- 季详情页：先 `refreshSeries(seriesId)`，从新系列里取当前季赋给 `season`；取不到时（扫描后季 id 变了）退回 `new Season(await getSeasonById(...))`。
- 两处仍保留 `applyIdMap()` 与「关掉正在播的旧集」——映射必须立刻落库，否则这一集播完写的还是旧 id。

## 二、设置页「回收站」

- 新路由 `/setting/trash`（`views/setting/trash.vue`，`SettingTrash`），菜单位于「通用」组，图标 `Delete`；加入 `PC_ONLY_ROUTES`——删除是写操作，手机与只读设备连入口一起收掉（服务端 `DELETE /data/**` 另有本机/管理码校验）。
- `components/setting/TrashSettingsCard.vue`：
    - 摘要与 meta 给出「N 个库根 / M 个文件 / 占用」；
    - 按库根分组，组头是根路径 + 数量/体积 + 「清空」，行是文件名（去掉 14 位时间戳前缀显示，全名走 `el-tooltip`）+ 大小 + 时间 + 常驻的删除图标；
- **逐个勾选**：行与组头都有勾选框（组头是 indeterminate 全选），选中后工具栏出现「删除选中 N 个」，按根分组、每批 20 个提交；
    - 「全部清空」逐根发请求（服务端的删除单位是「一个根 + 文件名」，一个根失败不拖住其它根）；
    - 三处删除都先 `confirmDialog`，文案写清数量、体积与不可恢复；
- 按钮全部套 `.el-button--panel`：全局 `button.scss` 只给这个变体的文字按钮做了深色 hover，不套就会走 Element 默认的 `--el-fill-color-light`（悬停变白砖）与 danger 实心块（橙红在紫色主题里很跳）；
    - 删除后重新拉一次列表，不靠本地推算（多设备同时清理时本地删法会漂）。
- API：`getLibraryTrash()` / `deleteLibraryTrash(root, names?)`，类型在 `@types/library-trash.d.ts`。

## 三、验证

- Playwright（Edge 1440）打开 `/setting/trash`：菜单出现「回收站」，摘要「1 个库根共 1 个文件，占用 409.6 MB」，分组 `E:\动画`、文件名/409.6 MB/时间都渲染正确；点「删除」弹出确认框（文案含文件全名与体积），点「取消」后列表仍是 1 条，0 console error。
- **真实文件没有删**：那条 409.6 MB 的旧片源留给用户自己决定；删除链路由服务端 10 例单测覆盖。
- `vue-tsc --build` 通过；`pnpm --filter web build-only` 通过。
- 换源刷新的修复只做了代码路径核对与类型检查，**没有在真实库上跑一次换源**（会移动用户的视频并把集 id 改掉），建议你在界面上换一集验证：换完当前页应立即显示新文件名与集数。
