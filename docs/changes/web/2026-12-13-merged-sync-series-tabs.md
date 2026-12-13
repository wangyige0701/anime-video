# 合并同步按系列分子 tab

## 背景

合并组的季来自不同系列，各自写自己的库文件与 `.img`。确认页（第 2 步）此前把所有季平铺在一屏里，用户分不清哪一行属于哪个系列，「系列资料」分组也只对主系列有意义。图片落盘位置本来已按季所属系列隔离（`nodeTargetOf()` / `applyChangeSet()` 问 `season.getSeries()`），缺的是界面上的归属呈现。

## 改动

- 服务端 `PreviewSeason` / `LocalSeasonInput` 增加 `seriesTitle`（`readSeasonInput()` 读 `season.getSeries().title`），`buildSeasonPreview()` 的 `Omit` 同步排除该字段。
- `useBangumiSync`：`BangumiSeasonProfileRow` 增加 `seriesId`、`seriesTitle`、`index`（tab 过滤后事件仍回写原始行）；新增 `profileTabs`，按 `seriesId` 保持预览顺序分组，`isMain` 判定 `scope.seriesId`。
- `ProfileStep`：`rows` 换成 `tabs`，顶部渲染系列子 tab（标题 + 季数 + 主系列标记，`role="tablist"`）；「系列资料」只在主系列 tab 出现，成员 tab 只列自己的季；单系列不渲染 tab 条。
- `PreviewStep`：合并组里每张季卡片加「系列：xxx」标签，单系列不显示。
- 图片保存路径不变：每个季仍按 `seriesId/seriesPath` 下载与校验，成员季落自己的 `.img`；`test/web/bangumi-image-pick.test.ts` 已有「不同系列各分一组」用例锁定。

## 验证

- Edge 真实页面（无职转生，2 系列 3 季）走完 match → preview：tab 条 2 项，主系列「2 季 主系列」高亮、成员「无职转生 1 季」；主系列栏有「系列资料 + 2 季」，切到成员栏只剩「无职转生 / 第三季」且无「系列资料」。0 pageerror。
- `test/server/bangumi-season-scope.test.ts` 夹具补 `seriesTitle`，15 例通过；`test/web/bangumi-image-pick.test.ts` 20 例通过；双端类型检查通过。
