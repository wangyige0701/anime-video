# 同步到第三步报「有图片引用不存在或不在该系列的 .img 内」

## 现象

系列详情页同步 Bangumi，走到第 3 步点「应用 N 项」，顶部提示：

```
季 d9a78a7b041db2fccbf523112b189735 有图片引用不存在或不在该系列的 .img 内
```

对应的系列是「乡下大叔成为剑圣」（`I:/番剧`），它合并了「乡下大叔成为剑圣 第二季」（`F:/动画`）；
报错的季正是**成员系列**里的那一季。

## 根因

图片下载**一律落在主系列**的 `.img`：

```ts
// scopes.ts（修复前）
downloadImages: (subjectIds, sizes) => downloadSeriesImages(seriesId, subjectIds, sizes);
```

而 `applyChangeSet` 校验季图集时问的是**季自己所属的系列**（`server/src/integrations/bangumi/sync.ts`
的 `season.getSeries().filterImageRefs()`）——成员季相对它自己的目录。于是用户的图被写进了
`I:/番剧/乡下大叔成为剑圣/.img`，成员季却要校验 `F:/动画/乡下大叔成为剑圣 第二季/.img`，整次拒绝。

盘上可以对上：报错时 `I:/番剧/乡下大叔成为剑圣/.img` 里新增了 `bgm-506258-common.jpg`、
`bgm-565701-common.jpg`，而 `F:/动画/乡下大叔成为剑圣 第二季/.img` 只有原来那张系列封面。

同一处错误还影响两条相关路径：

1. `ImagePicker` 的「已有」列表与缩略图地址用的是 `props.scope.seriesId` / `props.seriesPath`（主系列），
   成员季会列出**主系列**的图，选出来的引用在成员季自己的目录同样不存在；
2. 下载结果原先是 `Map<pickKey, ref>` 一张全局表，跨系列同名引用会互相覆盖。

## 修法

**服务端**（`server/src/integrations/bangumi/sync.ts`）

- `LocalSeasonInput` 增 `seriesId` / `seriesPath`，由 `readSeasonInput()` 用
  `season.getSeries()` 填；`readLocalSeasons()` 因此对合并组的每个季都带上来源系列。
- `PreviewSeason` 增同名字段，`withProfile` 处从季的输入透传——前端拿到的预览里，
  每个季都知道自己的图该落到哪。

**前端**

| 位置                            | 改动                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `BangumiSyncScope`              | 增 `seriesPath`（主系列目录）；`createSeriesScope` / `createSeasonScope` 多接一个路径参数                                               |
| `useBangumiSync.nodeTargetOf()` | 节点 → `{ seriesId, seriesPath }`：主节点用主系列，季节点用预览里的来源系列，缺字段回落主系列                                           |
| `collectDownloadGroups()`       | 入参改成 `(picks, seriesIdOf)`，按 **系列 + 尺寸** 分组：同系列跨节点仍只下一次，不同系列各下一次                                       |
| `submit()`                      | 下载结果改成 `Map<seriesId, Map<pickKey, ref>>`，引用按节点系列查                                                                       |
| `applyImagePicks()`             | 增 `seriesIdOf`，`resolvePicks()` 按节点的系列取下载结果                                                                                |
| `SyncDialog.pickImages()`       | `ImagePicker` 的 `seriesId` / `seriesPath` 改成 `nodeTargetOf(nodeKey)`；同时删掉冗余的 `props.seriesPath`（改由 scope 提供，单一来源） |

**为什么跨系列仍会下两份同名文件**：`F:/动画/.../ .img` 与 `I:/番剧/.../ .img` 是两个目录，
季图集引用是相对各自目录的 `.img/<文件名>`，无法共享一个文件。用户要的「一张图不能下两张」
在**同一系列内**是硬约束（`subjectIds` 去重 + 服务端 `findExisting` 复用），跨系列各一份是文件系统的必需，
但每个系列内只有一份、文件名相同。

## 影响面

- 系列级同步（合并组）与季级同步都走 `nodeTargetOf`；季级预览的 `seriesId` 与服务端的
  `scope.seriesId` 一致，行为不变。
- 主节点（系列图集）仍下到主系列、仍用 `scope.seriesId` 校验，未改动。
- 旧数据 / 旧接口没有 `seriesId` 时回落主系列，与修复前一致。

## 验证

- `test/web/bangumi-image-pick.test.ts`（19 例，新增/改写 4 例）：
    - 同一张外部图被主节点与季节点同时选中 → **只下一次**；
    - 跨系列 → 每组各一个 `seriesId`，各下一次；
    - 下载结果按系列隔离：A 系列成功不会让 B 系列的摘录通过。
- `test/server/bangumi-merge-scope.test.ts` 新增：成员季的图集引用只在主系列 `.img` 里 → 整次拒绝；
  在成员系列自己的 `.img` 里 → 正常写入。
- `test/server/bangumi-season-scope.test.ts` / `bangumi-merge-scope.test.ts`：`readSeasonInput()` 带出
  `seriesId` / `seriesPath`，合并组两个季分别指向 `series-1` / `series-2`。
- 真实库（`9bb0636028f778d203804bea6f12661d`）跑 `match`：预览范围确认包含成员季
  `d9a78a7b041db2fccbf523112b189735`；再对该季跑 `preview`，返回
  `seriesId = 359631cfe631da21ccc3e07125ca3a93`、`seriesPath = F://动画//乡下大叔成为剑圣 第二季`
  —— 与主系列 `I://番剧//乡下大叔成为剑圣` 不同，正是需要落盘的那一侧。
- 全量 `vitest` 133 文件 / 1264 例、web type-check、server tsc、`check-vue-tags` 通过。

## 未验证

- 没有在真实库里跑完整 `apply`（会改动用户的季图集与标题）。落盘目标由 `collectDownloadGroups()`
  的单测、真实 `preview` 返回的来源系列、以及服务端「成员季图集按自己系列校验」的用例三面覆盖。
- 没在真实库里实际下载一次成员季封面（会往用户目录写文件）；`writeImageFile()` 的写盘逻辑本次未改。
