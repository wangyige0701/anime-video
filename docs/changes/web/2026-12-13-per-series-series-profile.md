# 合并同步：每个系列 tab 都能改自己的系列资料

- 日期：2026-12-13
- 模块：web/server
- 类型：修复

## 背景

上一轮已经让「主季」按系列分开选，但确认页的**「系列资料」分组仍然只在主系列那一栏出现**：成员系列的 tab 里只有「系列主季」和它自己的季行，没有系列标题、也没有封面。

合并只是展示层的聚合。取消合并后成员是独立的一个系列，它的标题与封面属于它自己的库文件与 `.img`——同步时从来没写过，取消合并后就没有自己的系列资料可展示，看起来像「这个系列从来没同步过」。

## 改法

### 服务端

- `ApplyInput.memberSeries` 从「只有主季」扩成一组字段：`{ seriesId, title?, images?, mainSeasonId? }`，三个字段互相独立、缺省即不修改。`series` 仍然只写主系列。
- 校验按系列归属走：`images` 必须是**那个系列** `.img` 里的引用（拿主系列的图顶替会被拒），`mainSeasonId` 必须是它自己的季；主系列 id 出现在 `memberSeries` 里仍按参数错误拒绝。
- 写入顺序：标题与图集在季资料之前写（各自独立，不依赖季），主季指针仍在季资料之后写（投影读的是最终值）。结果里分别记 `memberTitle` / `memberImages` / `memberMainSeasonId`。

### 前端

- 快照新增 `members?: Array<{ seriesId, title, images }>`（由详情页 `loadMembers()` 一起带进来）。没有成员时字段缺省，快照形状与从前一致。
- 图片节点键按系列区分：主系列沿用 `series`，成员用 `series:<系列 id>`（`seriesImageNode()` / `isSeriesImageNode()` / `seriesIdOfImageNode()`）。预填读成员自己当前的图集，下载分组与 `apply` 都落到它自己的 `.img`；「已有图片」面板的目录也按该系列的 `seriesPath`。
- `BangumiProfileSeriesTab` 带上 `seriesTitle / seriesTitleInitial / seriesTitleSuggestions / imageNode / seriesImageUrls`：`ProfileStep` 的「系列资料」分组改成**每个 tab 都渲染**，标题输入与封面都读当前 tab。标题按 `seriesTitles: Record<seriesId, string>` 记草稿，切 tab 不互相覆盖；「用条目名」候选只列这个系列自己的季条目标题。
- 提交时把成员的标题与主季放进 `memberSeries`（只提交真改过的）；图片由 `applyImagePicks()` 合进同一条 `memberSeries` 项，不另起一条。页脚计数把成员的标题、封面张数一并算进去。

## 验证

- Playwright 拦截 `bangumi/match` / `bangumi/preview` / `images/download` / `bangumi/apply`（主系列 2 季 + 成员 1 季），在成员 tab 改标题、换封面后读取实际请求体：
    - 成员段：`{ seriesId: 成员, title: '无职转生 第三季（自定义）', mainSeasonId: 成员季, images: [原封面, 新下载] }`；
    - 主系列段只有 `mainSeasonId`（主系列没改）；
    - 图片下载请求指向 `/data/series/<成员 id>/images/download`（成员自己的 `.img`）。
- 成员 tab 的「系列资料」显示的是它自己的标题（`无职转生`）、只有自己那一季的「用条目名」候选；主系列 tab 仍显示 2 季候选。0 console error。
- 新增测试：`test/server/bangumi-merge-scope.test.ts` 3 例（成员标题+封面各记一项、成员封面必须是自己的引用、只有标题也能写）；`test/web/bangumi-image-pick.test.ts` 6 例（节点键映射、成员预填、成员图集写进 `memberSeries`、与当前一致时不上报、下载分组、计数）；`test/web/bangumi-sync.test.ts` 2 例（成员标题/封面计数、快照 `members` 与拷贝隔离）。
